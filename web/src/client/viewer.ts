/**
 * The viewer: the tunnel to a provider, and the status it shows. It answers
 * the requests of the site's frame over the tunnel (the service worker sends
 * them here, because a worker has no WebRTC), reloads the frame on a change,
 * keeps the address bar on the frame's page, and never gives up on the
 * provider: a lost tunnel is tried again, forever.
 */
import { addressFor, FILE_MOVED, movedTo, noteMove } from './utils/reader-look/index.ts'
import { Tunnel, type TunnelEvents, type TunnelResponse } from '../../../crates/agent-tunnel-wasm/dist/agent_tunnel_wasm.js'
import { signal } from 'visage-dom'

import { endProgress, showError, startProgress } from './components/toast/index.tsx'
import { agentLabel, VIEWER_HEADER } from './utils/agent/index.ts'
import { goesWell, pathText, pingText, SAMPLE_MS, type BarModel } from './utils/bar/index.ts'
import { fileLayers, type Layer, type Layers } from './utils/file-layers/index.ts'
import { loadingSign, shellSign, type Ring } from './utils/loading-sign/index.ts'
import { formatText, pageKind, TEXT_PAGE_MAX_BYTES } from './utils/file-page/index.ts'
import { zipFolder, zipName } from './utils/folder-zip/index.ts'
import { FILES_META, HELD_MS, HOST_TAG, MARKDOWN_ENTRY, SOURCE_ID } from './utils/markdown/assets/index.ts'
import { codeAsText, isCodeName, isPlainText } from './utils/code/index.ts'
import { downloadName, isDownload, isMarkdown, isMarkdownName } from './utils/markdown/kind/index.ts'
import { contentType, opensInOwnTab } from './utils/mime.ts'
import { viewerName } from './utils/viewer-name/index.ts'
import {
  isFetchRequest,
  isOwnerQuery,
  isStaleNotice,
  type FetchRequest,
  type ForgetRequest,
  type ShellReply,
  type WorkerSignal,
} from './utils/messages.ts'
import {
  beatMs,
  CLOSED_POLL_MS,
  CONNECT_LIMIT_MS,
  CONNECT_TIMEOUT_MS,
  FIRST_WAIT_MS,
  QUICK_TIMEOUT_MS,
  retryDelayMs,
  retryText,
  tries,
  Wait,
  withTimeout,
} from './utils/reconnect/index.ts'
import { reloadPlan, swapStylesheets } from './utils/reload/index.ts'
import { changedPaths, Fingerprint, ShownAnswers, type Used } from './utils/shown/index.ts'
import { fillStatusCards } from './utils/status-cards/index.ts'
import { emptyTransfer, sampled } from './utils/transfer/index.ts'
import { LISTING_QUERY, MODE_HEADER } from './utils/site/index.ts'
import { fileName, isTicket, newFrameId, SHARE_PREFIX, shellRoute, sitePath, siteRequest } from './utils/route/index.ts'
import { inShareMessage, savedMessage, WRONG_LINK, type Message } from './utils/message/index.ts'
import { openShares } from './utils/share-in-share/index.ts'
import { waitSign, type WaitSign } from './utils/wait-sign/index.ts'
import { loadWasm } from './utils/wasm.ts'

/** What the floating status shows. */
export const status = signal<BarModel>({
  state: 'connecting',
  detail: pathText(null),
  ping: pingText(null),
  bytesPerSecond: 0,
  // Nothing floats before the first page shows what it is.
  inPage: true,
})

/** The frame of the shared site, once the viewer has started. */
let siteFrame: HTMLIFrameElement | null = null
/** What this viewer has received, for the cards of a listing. */
let transfer = emptyTransfer()
/** A page has loaded in the frame: it is known whether it is a listing. */
let pageShown = false
/** From the start until a page of the share is seen in the frame: the wait sign speaks, and no floating status. */
let awaiting = true
/** What stands in place of the shared page. */
export const message = signal<Message | null>(null)
let sign: WaitSign | null = null

/** No page will come, and no try is made: `only` stands in its place. */
function showOnly(only: Message): void {
  endAwaiting()
  ring?.drop()
  message.value = only
}

/** A page is there, or none will come: the wait sign ends. */
function endAwaiting(): void {
  awaiting = false
  sign?.end()
}

/**
 * The status changed, or the frame shows another page. The floating status is
 * for a page of the shared site. A listing, which is agent-tunnel's own page,
 * has its cards for it (utils/status-cards), filled here. Until the first
 * page loads, it is not known which of the 2 comes, so nothing floats while
 * all goes well. Before a page is seen, the wait sign says what is wrong.
 */
function setStatus(patch: Partial<BarModel> = {}): void {
  const next = { ...status.value, ...patch }
  const doc = siteFrame?.contentDocument
  const inCards = doc ? fillStatusCards(doc, next, transfer) : false
  status.value = { ...next, inPage: inCards || (!pageShown && (awaiting || goesWell(next))) }
}

/**
 * 1 frame id per tab, kept across a refresh: the history entries from before
 * the refresh name it, so Back after a refresh still finds this shell.
 * `sessionStorage` is per tab, but a tab that a page opened with `window.open`
 * begins with a copy of it: a new load in a tab with an opener takes an id of
 * its own. A refresh, and a tab the browser dropped and brings back, are no new
 * load, and keep theirs. So does a tab the reader duplicated: 2 shells of the
 * same share then answer to 1 id, and either serves it.
 */
function tabFrameId(hash: string): string {
  const key = `agent-tunnel-frame:${hash}`
  const [load] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
  const copied = load?.type === 'navigate' && window.opener !== null
  const id = (copied ? null : sessionStorage.getItem(key)) ?? newFrameId()
  sessionStorage.setItem(key, id)
  return id
}

/** The open tunnel, or `null` while the shell connects again. */
let tunnel: Tunnel | null = null
/** The requests that came while there was no tunnel: they go out on the next one. */
let waiting: ((tunnel: Tunnel) => void)[] = []

function currentTunnel(): Promise<Tunnel> {
  return tunnel ? Promise.resolve(tunnel) : new Promise((resolve) => waiting.push(resolve))
}

const wait = new Wait()
let started = false

/**
 * Connect, and show the site in `frame`. Once: the page calls it when it
 * mounts. Nothing runs at import, as the server imports this module to render
 * the page.
 */
export function startViewer(frame: HTMLIFrameElement): void {
  if (started) return
  started = true
  const route = shellRoute(location.pathname)
  const element = document.querySelector('#wait')
  if (element) {
    ring = loadingSign(element)
    // It is on, in the HTML.
    ring.open((window as { agentTunnelOpened?: number }).agentTunnelOpened)
    sign = waitSign(ring, (next) => (message.value = next))
  }
  // Below the frame of another share, or a link with a part missing.
  if (!route || !isTicket(route.hash)) return showOnly(route ? WRONG_LINK : inShareMessage(new URL(location.href)))
  siteFrame = frame
  // Where a page in the frame finds it.
  Object.assign(window, { agentTunnelWait: ring })
  // A reload of the shell loads the frame's page anew, which can not tell: the first one is told.
  const [load] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
  Object.assign(window, { agentTunnelReloaded: load?.type === 'reload' })
  frame.addEventListener('load', () => {
    // Not the empty page the frame starts with.
    if (!frame.getAttribute('src')) return
    Object.assign(window, { agentTunnelReloaded: false })
    // The files, after a saved one.
    if (message.value?.name === 'saved' && frame.contentDocument?.URL !== 'about:blank') message.value = null
  })
  // A page that never ends it, as an old renderer from the browser's cache.
  frame.addEventListener('load', () => {
    // Not the empty page the frame starts with: the tunnel may still be on its way.
    if (frame.getAttribute('src')) ring?.limit(BACKSTOP_MS)
  })
  const frameId = tabFrameId(route.hash)
  asked = route.path
  askedFolder = sitePath(route.hash, frameId, asked.slice(0, asked.lastIndexOf('/') + 1))
  const markdown = isMarkdownName(fileName(route.path))
  signUntilSeen(frame, markdown)
  // Answered at once, even before the tunnel is up: the worker asks every
  // shell of a hash, and a slow answer holds up the requests of the other tabs.
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (isOwnerQuery(event.data)) event.ports[0]?.postMessage(event.data.frame === frameId)
    // The page the frame shows came from the worker's kept copy, and it has
    // changed since: show it again, now from the new copy.
    if (isStaleNotice(event.data) && frame.contentWindow?.location.href === event.data.url) frame.contentWindow.location.reload()
  })
  // Back online, or back in view (a laptop that slept): try now, not at the end of the backoff.
  window.addEventListener('online', () => {
    sign?.network()
    wait.wake()
  })
  window.addEventListener('offline', () => sign?.network())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') wait.wake()
  })
  void run(frame, route.hash, route.path, frameId).catch((error: unknown) => {
    console.error(error)
    endAwaiting()
    ring?.drop()
    setStatus({ state: 'disconnected' })
  })
}

/**
 * The ring of the open stays until the page is painted. A Markdown file's page
 * takes the ring over, and ends it once drawn. `markdown`: the link names such a
 * file, whose page is known by its load. Any other page ends it at its first
 * paint, not at its load: a large image can hold that up.
 */
function signUntilSeen(frame: HTMLIFrameElement, markdown: boolean): void {
  const seen = () => {
    if (!awaiting) return
    endAwaiting()
    const ours = frame.contentDocument?.querySelector(`${HOST_TAG}, #${SOURCE_ID}`)
    if (!ours) void ring?.done()
  }
  // Not the empty page the frame starts with.
  // A moment for its paint, which may come after the load.
  frame.addEventListener('load', () => frame.getAttribute('src') && setTimeout(seen, markdown ? 0 : PAINT_MS))
  if (markdown) return
  const look = () => {
    if (!awaiting) return
    // `null` for a page whose policy keeps it apart: its load tells.
    const view = frame.contentDocument?.defaultView
    if (view?.performance.getEntriesByName('first-contentful-paint').length) seen()
    else requestAnimationFrame(look)
  }
  look()
}

/** After its load, how long a page is waited for to paint. An empty one never does. */
const PAINT_MS = 200

/** After the frame's load: the limit a page has for itself, and more. */
const BACKSTOP_MS = HELD_MS + 2000

/** The shell's loading ring, which the pages in the frame use too. */
let ring: Ring | null = null
/** The path that the link asks for, or the one that its answer leads to. */
let asked = ''
/** The frame's URL of the folder that it is in. */
let askedFolder = ''

/**
 * The answer for the link has begun, with `status` and `head`; `sent` resolves
 * when it is all sent. If the frame is still empty after a moment, no page
 * comes: the browser saves the file. No header says which files that is, and
 * each browser has its own types. A message says so while the rest of the file
 * is on its way, then the folder shows behind it.
 */
async function askedCame(request: FetchRequest, status: number, head: [string, string][], sent: Promise<void>): Promise<void> {
  if (!awaiting || request.path.split('?', 1)[0] !== asked) return
  const header = (name: string) => head.find(([each]) => each.toLowerCase() === name)?.[1]
  // A redirect is no answer yet: the one it leads to is.
  const moved = status >= 300 && status < 400 ? header('location') : undefined
  if (moved !== undefined) {
    asked = new URL(moved, new URL(asked, location.origin)).pathname
    return
  }
  let whole = false
  void sent.then(() => (whole = true))
  await new Promise((resolve) => setTimeout(resolve, SAVE_MS))
  if (!awaiting || !frameEmpty()) return
  endAwaiting()
  // An answer with no file.
  if (NO_FILE.has(status)) return void ring?.done()
  // Only a share of files says how it reads them, and it has a list.
  const listed = header(MODE_HEADER) !== undefined
  if (listed) askedFolder += `?${LISTING_QUERY}`
  if (!whole) {
    await ring?.done()
    // Or a page that came late after all.
    if (!frameEmpty()) return
    message.value = savedMessage(downloadName(header('content-disposition') ?? null, fileName(asked)), listed)
  }
  await sent
  // Not at once: a navigation in the task of the file's last bytes may end the save.
  await new Promise((resolve) => setTimeout(resolve, SAVE_MS))
  // Not for the link of a folder, whose own answer is the file: it would be saved again.
  if (frameEmpty() && !asked.endsWith('/')) seeFiles()
  void ring?.done()
}

/** The frame is still on the empty page that it starts with. `false` for a page that keeps the shell out. */
const frameEmpty = () => siteFrame?.contentDocument?.URL === 'about:blank'

/** No Content, and Reset Content: the browser stays where it is. */
const NO_FILE = new Set([204, 205])

/** The folder that the saved file is in, in the frame: the shell stays, and so does the save. */
function seeFiles(): void {
  if (siteFrame) siteFrame.src = askedFolder
}

/** What a browser has to show a file, or to start a save, before the frame goes on. */
const SAVE_MS = 1000

async function run(frame: HTMLIFrameElement, hash: string, path: string, frameId: string): Promise<void> {
  await Promise.all([registerWorker(), loadWasm()])

  navigator.serviceWorker.addEventListener('message', (event) => {
    if (isFetchRequest(event.data) && event.data.hash === hash && event.ports[0]) {
      const port = event.ports[0]
      const request = event.data
      void currentTunnel().then((open) => answer(open, request, port))
    }
  })
  setInterval(sample, SAMPLE_MS)

  // Never give up: each lost connection is followed by a new one.
  for (let first = true; ; first = false) {
    const open = await connect(hash, first)
    tunnel = open
    if (awaiting) sign?.connected()
    for (const resolve of waiting) resolve(open)
    waiting = []
    // The sharer's dashboard names this viewer after its key: the same name here.
    setStatus({ state: 'connected', trying: false, name: viewerName(open.localId) })
    // For the sharer's preview, which this page may be in.
    Object.assign(window, { agentTunnelViewer: open.localId })
    sample()
    if (first) {
      frame.addEventListener('load', () => followFrame(frame))
      frame.src = sitePath(hash, frameId, path + location.search + location.hash)
    } else {
      void catchUp(open, frame, hash).catch((error: unknown) => {
        // Lost again: the next tunnel compares.
        if (open.closed) return
        console.warn('agent-tunnel: the page could not be compared, loading it again', error)
        frame.contentWindow?.location.reload()
      })
    }
    void reloadOnChange(open, frame, hash)

    while (!open.closed) await new Promise((resolve) => setTimeout(resolve, CLOSED_POLL_MS))
    open.close()
    tunnel = null
    setStatus({ state: 'disconnected', trying: true, detail: 'reconnecting…' })
  }
}

/** Try to connect now: beside the try that runs, or in place of the wait for the next one. */
let tryNow = () => {}

/** The button of the message. */
export function pressMessage(): void {
  if (message.value?.name === 'saved') return seeFiles()
  sign?.again()
  tryNow()
}

/** A tunnel to `hash`, tried until 1 opens. `first`: the shell has not been connected yet. */
async function connect(hash: string, first: boolean): Promise<Tunnel> {
  const close = (late: Tunnel) => late.close()
  // 1 long try always runs, for a slow connection, and the ones beside it are short.
  let long = false
  const tryOnce = async () => {
    if (long) return withTimeout(Tunnel.connect(hash, QUICK_TIMEOUT_MS + 3000), QUICK_TIMEOUT_MS, close)
    long = true
    try {
      return await withTimeout(Tunnel.connect(hash, CONNECT_LIMIT_MS), CONNECT_TIMEOUT_MS, close)
    } finally {
      long = false
    }
  }
  const began = Date.now()
  for (let attempt = 0; ; attempt++) {
    if (awaiting) sign?.trying()
    const { result, again } = tries(tryOnce, close)
    tryNow = again
    let timer: ReturnType<typeof setTimeout>
    const beat = () => {
      if (message.value !== null && document.visibilityState === 'visible') again()
      timer = setTimeout(beat, beatMs(Date.now() - began))
    }
    timer = setTimeout(beat, beatMs(0))
    try {
      return await result
    } catch (error) {
      // No ticket: a part of the link is missing, and no try can succeed.
      if (awaiting && String(error).includes('decode the hash')) {
        showOnly(WRONG_LINK)
        return new Promise(() => {})
      }
      console.warn('agent-tunnel: no connection, trying again', error)
    } finally {
      clearTimeout(timer)
    }
    tryNow = () => wait.wake()
    const waitMs = awaiting ? retryDelayMs(attempt, FIRST_WAIT_MS) : retryDelayMs(attempt)
    setStatus({ state: first ? 'connecting' : 'disconnected', trying: false, detail: retryText(waitMs) })
    await wait.sleep(waitMs)
    setStatus({ trying: true, detail: first ? pathText(null) : 'reconnecting…' })
  }
}

/**
 * Hot reload: a folder provider pushes the paths that change on disk. A
 * provider with nothing to watch never opens the stream, and `events()`
 * fails when the tunnel closes.
 */
async function reloadOnChange(open: Tunnel, frame: HTMLIFrameElement, hash: string): Promise<void> {
  let events: TunnelEvents
  try {
    events = await open.events()
  } catch {
    return
  }
  for (;;) {
    const change = await events.next()
    if (!change) return
    const { paths } = JSON.parse(change) as { paths: string[] }
    await showChange(frame, hash, paths)
  }
}

/** Files changed: swap the styles in place, or load the page again. */
async function showChange(frame: HTMLIFrameElement, hash: string, paths: string[]): Promise<void> {
  await forgetKept(hash)
  const doc = frame.contentDocument
  if (reloadPlan(paths) === 'styles' && doc) swapStylesheets(doc, Date.now())
  else frame.contentWindow?.location.reload()
}

/** What the frame's pages were made from, to compare after a lost tunnel. */
const shownAnswers = new ShownAnswers()

/**
 * A new tunnel after a lost one: the page may have missed a change. Ask for
 * its files again, and show it anew only if one of them is not the same. A
 * tab in the background loses its tunnel often (the browser slows its timers),
 * and to load the page each time made it blink and lose its place.
 */
async function catchUp(open: Tunnel, frame: HTMLIFrameElement, hash: string): Promise<void> {
  const doc = frame.contentDocument
  const used = doc?.defaultView && usedFiles(doc.defaultView)
  // No page of the share: the browser's own error page, for one.
  if (!used) return frame.contentWindow?.location.reload()
  const changed = await changedPaths(shownAnswers.toCompare(used), (path, headers) => fingerprintNow(open, path, headers))
  // Another page by now: it came over the new tunnel.
  if (changed.length === 0 || frame.contentDocument !== doc) return
  const paths = changed.map((path) => path.split('?', 1)[0]!)
  await showChange(frame, hash, paths)
}

/** The files of this build's Markdown renderer, which no share holds. */
function ownFiles(): string[] {
  return document.querySelector<HTMLMetaElement>(`meta[name="${FILES_META}"]`)?.content.split(' ') ?? []
}

/** The page of `view` and each file it loaded, or `null` if it is no page of the share. */
function usedFiles(view: Window): Used[] | null {
  // The address the page was loaded from: `pushState` may have changed the one it shows.
  const page = view.performance.getEntriesByType('navigation')[0]?.name ?? view.location.href
  const site = siteRequest(new URL(page, view.location.href))
  if (!site) return null
  const files = view.performance.getEntriesByType('resource') as PerformanceResourceTiming[]
  return [
    { path: site.path, byScript: false },
    ...files.flatMap(({ name, initiatorType }) => {
      const url = new URL(name)
      if (url.origin !== location.origin || ownFiles().includes(url.pathname)) return []
      // A root-absolute URL of the site left the frame prefix: it is its own path.
      const path = siteRequest(url)?.path ?? url.pathname + url.search
      return [{ path, byScript: !['link', 'script', 'img', 'css', 'image', 'iframe'].includes(initiatorType) }]
    }),
  ]
}

async function fingerprintNow(open: Tunnel, path: string, headers: [string, string][]): Promise<string> {
  const response = await ask(open, { method: 'GET', path, headers, body: null })
  const print = new Fingerprint(response.status)
  for await (const bytes of bodyOf(response)) {
    print.add(bytes)
    // The body ends here. Its print is of no answer the page has: those are never too big.
    if (print.tooBig) response.cancel()
  }
  response.free()
  return String(print)
}

/** How long a reload waits for the worker to drop the kept pages: a stopped worker starts slow. */
const FORGET_TIMEOUT_MS = 1000

/** The files changed on disk: the worker drops its kept pages of `hash`, so the reload gets the new ones. */
function forgetKept(hash: string): Promise<void> {
  const worker = navigator.serviceWorker.controller
  if (!worker) return Promise.resolve()
  return new Promise((resolve) => {
    const channel = new MessageChannel()
    const timer = setTimeout(resolve, FORGET_TIMEOUT_MS)
    channel.port1.onmessage = () => {
      clearTimeout(timer)
      resolve()
    }
    const request: ForgetRequest = { type: 'forget', hash }
    worker.postMessage(request, [channel.port2])
  })
}

/** The link a click is on, also inside a shadow root, where `event.target` is its host. */
function clickedLink(event: Event): HTMLAnchorElement | null {
  const target = event.composedPath()[0] as Element | undefined
  return target?.closest?.('a[href]') ?? null
}

/**
 * A link to a file that {@link opensInOwnTab} opens in a tab of its own, on every
 * platform alike. This tab stays the tunnel: the worker answers the new tab
 * through it. In the click, so the tab is allowed.
 */
function openFilesInTab(view: Window): void {
  view.document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0) return
    if ((event.target as Element | null)?.closest?.('[data-agent-tunnel-download]')) {
      event.preventDefault()
      void downloadFolder(view)
      return
    }
    const link = clickedLink(event)
    if (!link || link.hasAttribute('download')) return
    const url = new URL(link.href, view.location.href)
    if (url.origin !== location.origin || !opensInOwnTab(url.pathname)) return
    // Text opens in place, over the page (openFilesInPlace): no tab to come back from.
    if (inPlaceKind(url) !== null) return
    event.preventDefault()
    view.open(url.href, '_blank', 'noopener')
  })
}

/** The download under way, if any: 1 at a time. */
let zipping: AbortController | null = null

/**
 * The least time the toast of a Download stays: a small folder zips in a
 * moment, and a toast that flashes says nothing of what happened.
 */
const ZIP_TOAST_MIN_MS = 2000

/** Resolve after `ms`, or reject at once if `signal` aborts first. */
function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(signal.reason)
    })
  })
}

/**
 * The Download of a folder listing: zip the folder that the frame shows, here
 * in the browser (utils/folder-zip), then save it. The toast says how far it
 * is, with Cancel. The frame's own fetch, so its worker answers each request
 * through the tunnel.
 */
async function downloadFolder(view: Window): Promise<void> {
  if (zipping) return
  const cancel = new AbortController()
  zipping = cancel
  const stop = () => cancel.abort()
  const folderUrl = new URL('.', view.location.href)
  const name = zipName(siteRequest(folderUrl)?.path ?? '/')
  const started = performance.now()
  startProgress(`Listing ${name.replace(/\.zip$/, '')}…`, 'Listing…', stop)
  try {
    const blob = await zipFolder(
      folderUrl.href,
      (url, init) => view.fetch(url, init),
      ({ done, total }) => startProgress(`Zipping ${done} of ${total} files…`, `${done} of ${total}`, stop),
      cancel.signal,
    )
    // Ready sooner: the toast stays its least time, and Cancel still works.
    await delay(ZIP_TOAST_MIN_MS - (performance.now() - started), cancel.signal)
    endProgress()
    save(blob, name)
  } catch (error) {
    if (cancel.signal.aborted) endProgress()
    else showError(`The download failed: ${(error as Error).message}`, 'Download failed')
  } finally {
    zipping = null
  }
}

/** Hand `blob` to the browser as a file named `name`. */
function save(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.append(link)
  link.click()
  link.remove()
  // The browser has the file by now; free the memory a little later.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** The address of the shell at the frame's last page, once one was followed. */
let seen: string | null = null

/**
 * Keep the address bar on the page that the frame shows, so the URL is the
 * deep link to share and a refresh lands there. `replaceState`, not
 * `pushState`: the frame's own navigation already made the history entry.
 */
function followFrame(frame: HTMLIFrameElement): void {
  const view = frame.contentWindow
  if (!view) return
  // A listing shows the status in its own cards; any other page, floating.
  pageShown = true
  setStatus()
  // First: a file of another share is for its own viewer.
  openShares(view)
  openFilesInTab(view)
  const sync = () => {
    const link = addressFor(window, view, new URL(view.location.href))
    // At first, what the shell was loaded at.
    const before = seen ?? location.href
    if (link) history.replaceState(null, '', link)
    // Back and Forward change it too, with nothing to replace here.
    // A file's own page noted its move at its start.
    if (location.href !== before && location.href !== movedTo(window)) {
      noteMove(window)
      // What the frame shows now is read by Safari: the old file too, while the next one loads.
      if (location.href.split('#')[0] !== before.split('#')[0]) view.dispatchEvent(new Event(FILE_MOVED))
    }
    seen = location.href
    document.title = view.document.title || 'agent-tunnel'
  }
  openFilesInPlace(view, sync)
  sync()
  // A page that changes its own URL fires no `load`. The Navigation API sees
  // every change, `pushState` too. Without it, see fragments and Back.
  const navigation = (view as { navigation?: EventTarget }).navigation
  if (navigation) {
    navigation.addEventListener('currententrychange', sync)
  } else {
    view.addEventListener('hashchange', sync)
    view.addEventListener('popstate', sync)
  }
}

/** The history state of a file shown in place: its URL, and the entry's own name, as a file can be there twice. */
type InPlaceState = { agentTunnelFile: string; layer: string }

function isInPlaceState(state: unknown): state is InPlaceState {
  if (typeof state !== 'object' || state === null) return false
  const { agentTunnelFile, layer } = state as Partial<InPlaceState>
  return typeof agentTunnelFile === 'string' && typeof layer === 'string'
}

/** The share is of files, not of a server: an answer said how it reads them. */
let sharesFiles = false

/** What a link to `url` shows in place: an image, text, or nothing (it opens as a link does). */
function inPlaceKind(url: URL): 'image' | 'text' | 'code' | 'markdown' | null {
  if (!siteRequest(url)) return null
  const name = fileName(url.pathname)
  if (name === '') return null
  if (isMarkdownName(name)) return 'markdown'
  return sharesFiles && isCodeName(name) ? 'code' : pageKind(contentType(name))
}

/** The layer of the file at `src`: black, over the whole page. */
function fileLayer(view: Window, src: string, id: string, sync: () => void, pass: Layers['pass']): Layer {
  const doc = view.document
  const url = new URL(src)
  const kind = inPlaceKind(url)
  if (kind === 'markdown') {
    const element = doc.createElement(HOST_TAG)
    element.setAttribute('data-layer', '')
    element.setAttribute('style', 'position:fixed;inset:0;z-index:2147483647;background:#000')
    return { element, ready: fillMarkdown(view, url, id, element, sync, pass) }
  }
  const element = doc.createElement('div')
  element.setAttribute(
    'style',
    'position:fixed;inset:0;z-index:2147483647;background:#000;color:#fff;color-scheme:dark;overflow:auto;-webkit-overflow-scrolling:touch',
  )
  if (kind === 'image') {
    element.style.display = 'grid'
    element.style.placeItems = 'center'
    element.style.cursor = 'zoom-out'
    const image = doc.createElement('img')
    image.src = src
    image.alt = fileName(url.pathname)
    image.setAttribute('style', 'display:block;max-width:100%;max-height:100%;object-fit:contain')
    element.append(image)
    // A tap on the image goes back, as Back does.
    element.addEventListener('click', () => view.history.back())
    // A broken image has something to show too.
    return { element, ready: image.decode().catch(() => {}) }
  }
  const text = doc.createElement('pre')
  text.setAttribute(
    'style',
    'margin:0;padding:max(20px, env(safe-area-inset-top)) 20px 96px;font:14px/1.5 ui-monospace,"SF Mono",Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;-webkit-user-select:text;user-select:text',
  )
  element.append(text)
  return { element, ready: fillText(view, src, text, kind === 'code') }
}

/**
 * A link to an image or a text file shows it in place: on black, over the
 * page that links it, at the file's own address (`pushState`). Back takes
 * the layer away in the same document, with nothing to load or draw. A new
 * document for the file made Back swap 2 documents, and Safari, which shows
 * its snapshot of the page behind during the swipe, drew the file's document
 * again for 1 frame first: a blink; a file in a tab of its own made Back
 * come out of a tab, white first. A reload, or the file's address by itself,
 * still gets the file's own dark page (utils/file-page).
 */
function openFilesInPlace(view: Window, sync: () => void): void {
  const doc = view.document
  const at = () => view.location.pathname + view.location.search
  // Loaded at an entry a link pushed: a reload, or a hot one, left this document the file's own page,
  // with the page under it gone. That entry's URL, else null.
  const ownFile = isInPlaceState(view.history.state) ? at() : null
  /** By entry: the history entry it was opened from. */
  const from = new Map<string, { state: unknown; url: string }>()
  const layers: Layers = fileLayers(doc, {
    build: (id, url) => fileLayer(view, url, id, sync, layers.pass),
    abandon(id) {
      const before = from.get(id)
      if (!before) return
      view.history.replaceState(before.state, '', before.url)
      sync()
    },
    sign: shellSign(view),
  })
  doc.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const link = clickedLink(event)
    if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return
    const url = new URL(link.href, view.location.href)
    if (url.origin !== location.origin || inPlaceKind(url) === null) return
    event.preventDefault()
    const state: InPlaceState = { agentTunnelFile: url.href, layer: Math.random().toString(36).slice(2) }
    from.set(state.layer, { state: view.history.state, url: view.location.href })
    view.history.pushState(state, '', url.href)
    layers.open(state.layer, url.href, link)
    sync()
  })
  // Back closes it, Forward opens it again: the same document all along. But from a file's own page no
  // document is left for an entry under it: that one loads anew. Its own entry, and a place in it, are
  // the page as it is.
  view.addEventListener('popstate', (event) => {
    if (at() === ownFile) layers.hide()
    else if (isInPlaceState(event.state)) layers.restore(event.state.layer, event.state.agentTunnelFile)
    else if (ownFile !== null) view.location.reload()
    else layers.hide()
    sync()
  })
}

/**
 * The text of `src` into `into`, through the frame's fetch: JSON indented, and
 * past 2 MB cut. A file with the name of `code` may be no text, such as a video
 * `.ts`: that one opens as its link does without us.
 */
async function fillText(view: Window, src: string, into: HTMLElement, code: boolean): Promise<void> {
  try {
    // The file as it is now, not a kept copy: a layer stays as it is drawn.
    const answered = await view.fetch(src, { cache: 'no-cache' })
    const response = code ? await codeAsText(fileName(new URL(src).pathname), answered) : answered
    if (code && response.ok && !isPlainText(response)) {
      void response.body?.cancel()
      if (await leaveLayer(view, into)) view.location.assign(src)
      return
    }
    const text = await response.text()
    const cut = text.length > TEXT_PAGE_MAX_BYTES
    const shown = cut ? `${text.slice(0, TEXT_PAGE_MAX_BYTES)}\n\n… cut: the file is longer.` : text
    if (response.ok) into.textContent = formatText(response.headers.get('content-type'), shown)
    else sayIn(into, `${response.status}: the file did not open.`)
    // The rest is 1 tap away: the file in a tab of its own, whole, as the browser shows it.
    if (response.ok && cut) {
      const whole = into.ownerDocument.createElement('a')
      whole.href = src
      whole.target = '_blank'
      whole.rel = 'noopener'
      whole.textContent = 'Open the whole file'
      whole.setAttribute(
        'style',
        'display:block;padding:0 20px 96px;margin-top:-72px;font:17px/22px system-ui,sans-serif;color:#0091ff;text-decoration-color:rgb(0 145 255 / 0.5);text-underline-offset:0.18em',
      )
      into.after(whole)
    }
  } catch (error) {
    sayIn(into, `The file did not open: ${(error as Error).message}`)
  }
}

/** Our words in place of a file's text: the size of our text, not of the file's. */
function sayIn(into: HTMLElement, message: string): void {
  into.style.fontSize = '17px'
  into.style.lineHeight = '22px'
  into.textContent = message
}

/**
 * Back to the page that linked the file, or `false` if the reader left it
 * first. Settled only once the entry is left, so the empty layer never shows.
 */
async function leaveLayer(view: Window, layer: HTMLElement): Promise<boolean> {
  if (!layer.isConnected) return false
  await new Promise((resolve) => {
    view.addEventListener('popstate', resolve, { once: true })
    view.history.back()
  })
  return true
}

/**
 * Back to the page that linked the file, and the file saved. From the answer
 * at hand: a link with `download` does not go through the service worker.
 */
async function saveDownload(
  view: Window,
  layer: HTMLElement,
  response: Response,
  name: string,
  pass: Layers['pass'],
): Promise<void> {
  const file = await response.blob().catch((error: unknown) => {
    console.error(error)
    return null
  })
  if (!(await leaveLayer(view, layer)) || !file) return
  const link = view.document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = downloadName(response.headers.get('content-disposition'), name)
  view.document.body.append(link)
  // The page under may be drawn again, and keeping clicks to itself.
  pass(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

/** The Markdown file at `url`, rendered into `layer`. A renderer that does not load leaves the text. */
async function fillMarkdown(
  view: Window,
  url: URL,
  id: string,
  layer: HTMLElement,
  sync: () => void,
  pass: Layers['pass'],
): Promise<void> {
  // The page's own fetch first, so catch-up sees the file; a strict policy of that page may refuse it.
  const [response, renderer] = await Promise.all([
    view
      .fetch(url.href, { cache: 'no-cache' })
      .catch(() => fetch(url.href, { cache: 'no-cache' }))
      .catch((error: unknown) => error as Error),
    // By a full address at run time: the file is not part of this bundle.
    (import(new URL(MARKDOWN_ENTRY, location.origin).href) as Promise<typeof import('./markdown/index.ts')>).catch(
      (error: unknown) => {
        console.error(error)
        return null
      },
    ),
  ])
  if (!layer.isConnected) return
  const say = (message: string) => {
    const text = layer.ownerDocument.createElement('pre')
    text.setAttribute(
      'style',
      'margin:0;padding:20px;color:#fff;font:17px/22px monospace;white-space:pre-wrap;height:100%;overflow:auto',
    )
    text.textContent = message
    layer.append(text)
  }
  if (response instanceof Error) return say(`The file did not open: ${response.message}`)
  if (!response.ok) return say(`${response.status}: the file did not open.`)
  const type = response.headers.get('content-type')
  // A server that renders its Markdown itself: its own page, as a load of this address shows it.
  if (!isMarkdown(fileName(url.pathname), type)) return view.location.reload()
  // A download stays one, as it is for the file's address by itself.
  if (isDownload(response.headers.get('content-disposition')))
    return saveDownload(view, layer, response, fileName(url.pathname), pass)
  let source: string
  try {
    source = await response.text()
  } catch (error) {
    if (layer.isConnected) say(`The file did not open: ${(error as Error).message}`)
    return
  }
  if (!layer.isConnected) return
  // Too big to hold twice: the file itself, as a load of this address shows it.
  if (source.length > TEXT_PAGE_MAX_BYTES) return view.location.reload()
  if (!renderer) return say(source)
  await renderer.mount({
    host: layer,
    source,
    url,
    setHash(hash) {
      url.hash = hash
      const state: InPlaceState = { agentTunnelFile: url.href, layer: id }
      view.history.replaceState(state, '', url.href)
      sync()
    },
  })
}

async function registerWorker(): Promise<void> {
  await navigator.serviceWorker.register('/sw.js', { scope: SHARE_PREFIX })
  await navigator.serviceWorker.ready
}

/** Response body bytes from the wire, before decoding, since the last sample. */
let bytesSinceSample = 0

function sample(): void {
  const open = tunnel && !tunnel.closed ? tunnel : null
  const bytes = bytesSinceSample
  bytesSinceSample = 0
  // Before the status: the cards of a listing show this second too.
  transfer = sampled(transfer, bytes)
  setStatus({
    ...(open ? { detail: pathText(open.transport) } : {}),
    ping: pingText(open?.rttMs ?? null),
    bytesPerSecond: (bytes * 1000) / SAMPLE_MS,
  })
}

/** Send 1 request of this viewer over the tunnel. */
function ask(open: Tunnel, { method, path, headers, body }: Omit<FetchRequest, 'type' | 'hash'>): Promise<TunnelResponse> {
  // What this viewer runs, for the sharer's dashboard: a worker cannot read user-agent.
  const all = [...headers, [VIEWER_HEADER, agentLabel(navigator.userAgent, navigator.maxTouchPoints)]]
  return open.fetch(method, path, JSON.stringify(all), body ? new Uint8Array(body) : null)
}

/** The pieces of a body, with its wire bytes counted for the status. */
async function* bodyOf(response: TunnelResponse): AsyncGenerator<Uint8Array> {
  let counted = 0
  for (;;) {
    const bytes = await response.read()
    bytesSinceSample += response.wireBytes - counted
    counted = response.wireBytes
    if (!bytes) return
    yield bytes
  }
}

async function answer(open: Tunnel, request: FetchRequest, port: MessagePort): Promise<void> {
  const reply = (message: ShellReply, transfer: Transferable[] = []) => port.postMessage(message, transfer)
  let cancelled = false
  // A part of a file, as a player asks for, is no answer to compare.
  const compared = request.method === 'GET' && !request.headers.some(([name]) => name.toLowerCase() === 'range')
  let file = false
  const remember = (print: string | null) => shownAnswers.set(request.path, { headers: request.headers, print, file })
  try {
    const response = await ask(open, request)
    port.onmessage = ({ data }: MessageEvent<WorkerSignal>) => {
      if (data.type === 'cancel') {
        cancelled = true
        response.cancel()
      }
    }
    const head: [string, string][] = JSON.parse(response.headersJson)
    reply({ type: 'head', status: response.status, headers: head })
    const { status } = response
    let allSent = () => {}
    const sent = new Promise<void>((resolve) => (allSent = resolve))
    let begun = false
    const came = () => {
      if (!begun) void askedCame(request, status, head, sent)
      begun = true
    }
    // How the share reads its files, for the status: a file or listing reply says it.
    const mode = head.find(([name]) => name.toLowerCase() === MODE_HEADER)?.[1]
    if (mode === 'live' || mode === 'snapshot') setStatus({ live: mode === 'live' })
    file = mode !== undefined
    if (file) sharesFiles = true
    const print = new Fingerprint(response.status)
    for await (const bytes of bodyOf(response)) {
      if (cancelled) break
      if (compared) print.add(bytes)
      reply({ type: 'chunk', bytes }, [bytes.buffer])
      came()
    }
    response.free()
    if (compared) {
      if (cancelled || print.tooBig) shownAnswers.delete(request.path)
      else remember(String(print))
    }
    if (!cancelled) reply({ type: 'end' })
    came()
    allSent()
  } catch (error) {
    if (compared && !cancelled) remember(null)
    reply({ type: 'error', message: String(error) })
  }
}
