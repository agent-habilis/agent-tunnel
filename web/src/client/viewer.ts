/**
 * The viewer: the tunnel to a provider, and the status it shows. It answers
 * the requests of the site's frame over the tunnel (the service worker sends
 * them here, because a worker has no WebRTC), reloads the frame on a change,
 * keeps the address bar on the frame's page, and never gives up on the
 * provider: a lost tunnel is tried again, forever.
 */
import { Tunnel, type TunnelEvents, type TunnelResponse } from '../../../crates/agent-tunnel-wasm/dist/agent_tunnel_wasm.js'
import { signal } from 'visage-dom'

import { endProgress, showError, startProgress } from './components/toast/index.tsx'
import { agentLabel, VIEWER_HEADER } from './utils/agent/index.ts'
import { goesWell, pathText, pingText, SAMPLE_MS, type BarModel } from './utils/bar/index.ts'
import {
  ANSWER_TTL_MS,
  AnswerStore,
  formBody,
  formHeaders,
  GONE_STATUS,
  GONE_TEXT,
  type ClientHints,
  interceptPlan,
  Latest,
  MAX_REDIRECTS,
  nextStep,
  splitAnswerId,
  withAnswerId,
} from './utils/forms/index.ts'
import { formatText, pageKind, TEXT_PAGE_MAX_BYTES } from './utils/file-page/index.ts'
import { zipFolder, zipName } from './utils/folder-zip/index.ts'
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
import { CLOSED_POLL_MS, CONNECT_TIMEOUT_MS, retryDelayMs, retryText, Wait, withTimeout } from './utils/reconnect/index.ts'
import { reloadPlan, swapStylesheets } from './utils/reload/index.ts'
import { fillStatusCards } from './utils/status-cards/index.ts'
import { emptyTransfer, sampled } from './utils/transfer/index.ts'
import { MODE_HEADER } from './utils/site/index.ts'
import { newFrameId, SHARE_PREFIX, shellLinkFor, shellRoute, siteLocation, sitePath, siteRequest } from './utils/route/index.ts'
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

/**
 * The status changed, or the frame shows another page. The floating status is
 * for a page of the shared site. A listing, which is agent-tunnel's own page,
 * has its cards for it (utils/status-cards), filled here. Until the first
 * page loads, it is not known which of the 2 comes, so nothing floats while
 * all goes well: only a connection in trouble shows.
 */
function setStatus(patch: Partial<BarModel> = {}): void {
  const next = { ...status.value, ...patch }
  const doc = siteFrame?.contentDocument
  const inCards = doc ? fillStatusCards(doc, next, transfer) : false
  status.value = { ...next, inPage: inCards || (!pageShown && goesWell(next)) }
}

/**
 * 1 frame id per tab, kept across a refresh: the history entries from before
 * the refresh name it, so Back after a refresh still finds this shell.
 * `sessionStorage` is per tab, so another tab gets its own id.
 */
function tabFrameId(hash: string): string {
  const key = `agent-tunnel-frame:${hash}`
  const id = sessionStorage.getItem(key) ?? newFrameId()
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
  const route = shellRoute(location.pathname)
  if (started || !route) return
  started = true
  siteFrame = frame
  const frameId = tabFrameId(route.hash)
  // Answered at once, even before the tunnel is up: the worker asks every
  // shell of a hash, and a slow answer holds up the requests of the other tabs.
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (isOwnerQuery(event.data)) event.ports[0]?.postMessage(event.data.frame === frameId)
    // The page the frame shows came from the worker's kept copy, and it has
    // changed since: show it again, now from the new copy.
    if (isStaleNotice(event.data) && frame.contentWindow?.location.href === event.data.url) frame.contentWindow.location.reload()
  })
  // Back online, or back in view (a laptop that slept): try now, not at the end of the backoff.
  window.addEventListener('online', () => wait.wake())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') wait.wake()
  })
  void run(frame, route.hash, route.path, frameId).catch((error: unknown) => {
    console.error(error)
    setStatus({ state: 'disconnected' })
  })
}

async function run(frame: HTMLIFrameElement, hash: string, path: string, frameId: string): Promise<void> {
  await Promise.all([registerWorker(), loadWasm()])

  navigator.serviceWorker.addEventListener('message', (event) => {
    if (isFetchRequest(event.data) && event.data.hash === hash && event.ports[0]) {
      const port = event.ports[0]
      const request = event.data
      void currentTunnel().then((open) => answer(open, request, port, frameId))
    }
  })
  setInterval(sample, SAMPLE_MS)

  // Never give up: each lost connection is followed by a new one.
  for (let first = true; ; first = false) {
    const open = await connect(hash, first)
    tunnel = open
    for (const resolve of waiting) resolve(open)
    waiting = []
    // The sharer's dashboard names this viewer after its key: the same name here.
    setStatus({ state: 'connected', trying: false, name: viewerName(open.localId) })
    sample()
    if (first) {
      frame.addEventListener('load', () => {
        watchForms(frame, hash, frameId)
        followFrame(frame)
      })
      frame.src = sitePath(hash, frameId, path + location.search + location.hash)
    } else {
      // The page may have missed changes, or requests, while the tunnel was down.
      frame.contentWindow?.location.reload()
    }
    void reloadOnChange(open, frame, hash)

    while (!open.closed) await new Promise((resolve) => setTimeout(resolve, CLOSED_POLL_MS))
    open.close()
    tunnel = null
    formWatch.clear()
    setStatus({ state: 'disconnected', trying: true, detail: 'reconnecting…' })
  }
}

/** A tunnel to `hash`, tried until 1 opens. `first`: the shell has not been connected yet. */
async function connect(hash: string, first: boolean): Promise<Tunnel> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await withTimeout(Tunnel.connect(hash), CONNECT_TIMEOUT_MS, (late) => late.close())
    } catch (error) {
      console.warn('agent-tunnel: no connection, trying again', error)
    }
    const waitMs = retryDelayMs(attempt)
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
  for (let stamp = 1; ; stamp++) {
    const change = await events.next()
    if (!change) return
    const { paths } = JSON.parse(change) as { paths: string[] }
    await forgetKept(hash)
    const doc = frame.contentDocument
    if (reloadPlan(paths) === 'styles' && doc) swapStylesheets(doc, stamp)
    else frame.contentWindow?.location.reload()
  }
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
    const link = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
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
  openFilesInTab(view)
  const sync = () => {
    const link = shellLinkFor(new URL(view.location.href))
    if (link && link !== location.pathname + location.search + location.hash) history.replaceState(null, '', link)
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

/** The history state of a file shown in place: its URL. */
type InPlaceState = { agentTunnelFile: string }

const FILE_LAYER = 'agent-tunnel-file'

function isInPlaceState(state: unknown): state is InPlaceState {
  return typeof state === 'object' && state !== null && typeof (state as InPlaceState).agentTunnelFile === 'string'
}

/** What a link to `url` shows in place: an image, text, or nothing (it opens as a link does). */
function inPlaceKind(url: URL): 'image' | 'text' | null {
  if (!siteRequest(url)) return null
  const name = decodeURIComponent(url.pathname.split('/').at(-1) ?? '')
  return name === '' ? null : pageKind(contentType(name))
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
  const hide = () => doc.getElementById(FILE_LAYER)?.remove()
  const show = (src: string) => {
    hide()
    const url = new URL(src)
    const kind = inPlaceKind(url)
    const layer = doc.createElement('div')
    layer.id = FILE_LAYER
    layer.setAttribute(
      'style',
      'position:fixed;inset:0;z-index:2147483647;background:#000;color:#fff;color-scheme:dark;overflow:auto;-webkit-overflow-scrolling:touch',
    )
    if (kind === 'image') {
      layer.style.display = 'grid'
      layer.style.placeItems = 'center'
      layer.style.cursor = 'zoom-out'
      const image = doc.createElement('img')
      image.src = src
      image.alt = decodeURIComponent(url.pathname.split('/').at(-1) ?? '')
      image.setAttribute('style', 'display:block;max-width:100%;max-height:100%;object-fit:contain')
      layer.append(image)
      // A tap on the image goes back, as Back does.
      layer.addEventListener('click', () => view.history.back())
    } else {
      const text = doc.createElement('pre')
      text.setAttribute(
        'style',
        'margin:0;padding:max(20px, env(safe-area-inset-top)) 20px 96px;font:14px/1.5 ui-monospace,"SF Mono",Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;-webkit-user-select:text;user-select:text',
      )
      layer.append(text)
      void fillText(view, src, text)
    }
    doc.body.append(layer)
  }
  doc.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const link = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
    if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return
    const url = new URL(link.href, view.location.href)
    if (url.origin !== location.origin || inPlaceKind(url) === null) return
    event.preventDefault()
    const state: InPlaceState = { agentTunnelFile: url.href }
    view.history.pushState(state, '', url.href)
    show(url.href)
    sync()
  })
  // Back closes it, Forward opens it again: the same document all along.
  view.addEventListener('popstate', (event) => {
    if (isInPlaceState(event.state)) show(event.state.agentTunnelFile)
    else hide()
    sync()
  })
}

/** The text of `src` into `into`, through the frame's fetch: JSON indented, and past 2 MB cut. */
async function fillText(view: Window, src: string, into: HTMLElement): Promise<void> {
  try {
    const response = await view.fetch(src)
    const text = await response.text()
    const cut = text.length > TEXT_PAGE_MAX_BYTES
    const shown = cut ? `${text.slice(0, TEXT_PAGE_MAX_BYTES)}\n\n… cut: the file is longer.` : text
    into.textContent = response.ok
      ? formatText(response.headers.get('content-type'), shown)
      : `${response.status}: the file did not open.`
    // The rest is 1 tap away: the file in a tab of its own, whole, as the browser shows it.
    if (response.ok && cut) {
      const whole = into.ownerDocument.createElement('a')
      whole.href = src
      whole.target = '_blank'
      whole.rel = 'noopener'
      whole.textContent = 'Open the whole file'
      whole.setAttribute(
        'style',
        'display:block;padding:0 20px 96px;margin-top:-72px;font:16px/1.5 system-ui,sans-serif;color:#0091ff',
      )
      into.after(whole)
    }
  } catch (error) {
    into.textContent = `The file did not open: ${(error as Error).message}`
  }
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

async function answer(open: Tunnel, request: FetchRequest, port: MessagePort, frameId: string): Promise<void> {
  const reply = (message: ShellReply, transfer: Transferable[] = []) => port.postMessage(message, transfer)
  let cancelled = false
  try {
    // What this viewer runs, for the sharer's dashboard: a worker cannot read user-agent.
    const headers = [...request.headers, [VIEWER_HEADER, agentLabel(navigator.userAgent, navigator.maxTouchPoints)]]
    const { path, id } = splitAnswerId(request.path)
    // The page that a form post answered: kept for the frame that sent the form, and for it only.
    const response =
      id === null
        ? await open.fetch(request.method, path, JSON.stringify(headers), request.body ? new Uint8Array(request.body) : null)
        : (answers.take(frameId, id) ?? textAnswer(GONE_STATUS, GONE_TEXT))
    port.onmessage = ({ data }: MessageEvent<WorkerSignal>) => {
      if (data.type === 'cancel') {
        cancelled = true
        response.cancel()
      }
    }
    const head: [string, string][] = JSON.parse(response.headersJson)
    reply({ type: 'head', status: response.status, headers: head })
    // How the share reads its files, for the status: a file or listing reply says it.
    const mode = head.find(([name]) => name.toLowerCase() === MODE_HEADER)?.[1]
    if (mode === 'live' || mode === 'snapshot') setStatus({ live: mode === 'live' })
    let counted = 0
    for (;;) {
      const bytes = await response.read()
      bytesSinceSample += response.wireBytes - counted
      counted = response.wireBytes
      if (!bytes || cancelled) break
      reply({ type: 'chunk', bytes }, [bytes.buffer])
    }
    response.free()
    if (!cancelled) reply({ type: 'end' })
  } catch (error) {
    reply({ type: 'error', message: String(error) })
  }
}

/** What the shell shows for a request: a tunnel response, or a short text of its own. */
type Answer = Pick<TunnelResponse, 'status' | 'headersJson' | 'wireBytes' | 'read' | 'free' | 'cancel'>

/** The form handlers of the page that the frame shows now. A new page, or a lost tunnel, takes the old ones away. */
const formWatch = new Latest()

/** The answers of the forms that this shell sent, until their frame asks for them. */
const answers = new AnswerStore<Answer>(ANSWER_TTL_MS)

function textAnswer(status: number, text: string): Answer {
  let bytes: Uint8Array | undefined = new TextEncoder().encode(text)
  return {
    status,
    headersJson: JSON.stringify([['content-type', 'text/plain; charset=utf-8']]),
    wireBytes: 0,
    read: async () => {
      const next = bytes
      bytes = undefined
      return next
    },
    free: () => {},
    cancel: () => {},
  }
}

/**
 * A browser gives the service worker no body for a form that a page posts. So the shell catches
 * the submit in the frame, sends the form over the tunnel with its own body, and shows the
 * answer. A form that the rules in `utils/forms` do not take goes the browser's own way.
 * `form.submit()` fires no `submit` event, so it is wrapped too.
 */
function watchForms(frame: HTMLIFrameElement, hash: string, frameId: string): void {
  const view = frame.contentWindow as (Window & typeof globalThis) | null
  const doc = frame.contentDocument
  if (!view || !doc) return
  // The answer id asked for this page once. The clean path is the page's address.
  const { path, id } = splitAnswerId(view.location.pathname + view.location.search)
  if (id !== null) view.history.replaceState(null, '', path + view.location.hash)

  const base = new URL(sitePath(hash, frameId, '/'), location.href).href
  const post = (form: HTMLFormElement, submitter: HTMLElement | null): boolean => {
    const plan = interceptPlan(form, submitter as HTMLButtonElement | null, base)
    if (!plan) return false
    void sendForm(hash, frameId, view, plan, submitter ? new FormData(form, submitter) : new FormData(form))
    return true
  }
  const listening = new AbortController()
  doc.addEventListener(
    'submit',
    (event) => {
      if (event.defaultPrevented) return
      if (post(event.target as HTMLFormElement, (event as SubmitEvent).submitter)) event.preventDefault()
    },
    { signal: listening.signal },
  )
  const submit = view.HTMLFormElement.prototype.submit
  view.HTMLFormElement.prototype.submit = function (this: HTMLFormElement) {
    if (!post(this, null)) submit.call(this)
  }
  formWatch.set(() => {
    listening.abort()
    view.HTMLFormElement.prototype.submit = submit
  })
}

async function sendForm(
  hash: string,
  frameId: string,
  view: Window,
  plan: { url: URL; enctype: string },
  entries: FormData,
): Promise<void> {
  // The tunnel of the moment of the send, not of the load of the page: a form sent after a reconnect must not use the old one.
  const tunnel = await currentTunnel()
  const { contentType, bytes } = await formBody(entries, plan.enctype)
  const data = (navigator as { userAgentData?: ClientHints }).userAgentData
  const headers = JSON.stringify(
    formHeaders(contentType, {
      origin: location.origin,
      referer: view.location.href,
      userAgent: navigator.userAgent,
      hints: data ? { brands: data.brands, mobile: data.mobile, platform: data.platform } : null,
    }),
  )
  const method = 'POST'
  let path = siteRequest(plan.url)?.path ?? '/'
  try {
    for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
      const response = await tunnel.fetch(method, path, method === 'POST' ? headers : '[]', method === 'POST' ? bytes : null)
      const location =
        (JSON.parse(response.headersJson) as [string, string][]).find(([name]) => name.toLowerCase() === 'location')?.[1] ?? null
      const step = nextStep(response.status, location)
      if (step === 'show' || !location) {
        const id = answers.put(frameId, response)
        view.location.assign(sitePath(hash, frameId, withAnswerId(path, id)))
        return
      }
      response.cancel()
      response.free()
      // A relative location resolves against the page that was asked, as in the service worker.
      const asked = new URL(sitePath(hash, frameId, path), globalThis.location.href)
      const target = new URL(siteLocation(location, { hash, frame: frameId }), asked)
      const next = target.origin === asked.origin ? siteRequest(target) : null
      if (step === 'get' || !next) {
        view.location.assign(target.href)
        return
      }
      path = next.path
    }
    throw new Error(`more than ${MAX_REDIRECTS} redirects`)
  } catch (error) {
    const id = answers.put(frameId, textAnswer(502, `agent-tunnel: the form could not be sent: ${String(error)}\n`))
    view.location.assign(sitePath(hash, frameId, withAnswerId(path, id)))
  }
}
