/**
 * The shell page at `/app/<hash>/<path>`. It holds the tunnel, draws the status bar,
 * and shows the shared site in an iframe. The service worker sends each fetch
 * of the iframe here, because a worker has no WebRTC.
 */
import { Tunnel, type TunnelEvents, type TunnelResponse } from '../../crates/agent-tunnel-wasm/dist/agent_tunnel_wasm.js'

import { mountBar, pathText, pingText, SAMPLE_MS, type BarModel } from './bar.ts'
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
} from './forms.ts'
import { isFetchRequest, isOwnerQuery, type FetchRequest, type ShellReply, type WorkerSignal } from './messages.ts'
import { CLOSED_POLL_MS, CONNECT_TIMEOUT_MS, retryDelayMs, retryText, Wait, withTimeout } from './reconnect.ts'
import { reloadPlan, swapStylesheets } from './reload.ts'
import { newFrameId, shellLinkFor, shellRoute, siteLocation, sitePath, siteRequest, type ShellRoute } from './route.ts'
import { loadWasm } from './wasm.ts'

const route = shellRoute(location.pathname)
const frameId = tabFrameId()

// Answered at once, even before the tunnel is up: the worker asks every
// shell of a hash, and a slow answer holds up the requests of the other tabs.
navigator.serviceWorker.addEventListener('message', (event) => {
  if (isOwnerQuery(event.data)) event.ports[0]?.postMessage(event.data.frame === frameId)
})
const bar = mountBar(document.querySelector('#bar')!)
const frame = document.querySelector<HTMLIFrameElement>('#site')!

const model: BarModel = {
  state: 'connecting',
  detail: pathText(null),
  ping: pingText(null),
  bytesPerSecond: 0,
}
bar.update(model)

if (route) {
  void start(route).catch((error: unknown) => {
    console.error(error)
    model.state = 'disconnected'
    bar.update(model)
  })
}

/** The open tunnel, or `null` while the shell connects again. */
let tunnel: Tunnel | null = null
/** The requests that came while there was no tunnel: they go out on the next one. */
let waiting: ((tunnel: Tunnel) => void)[] = []

function currentTunnel(): Promise<Tunnel> {
  return tunnel ? Promise.resolve(tunnel) : new Promise((resolve) => waiting.push(resolve))
}

const wait = new Wait()
// Back online, or back in view (a laptop that slept): try now, not at the end of the backoff.
window.addEventListener('online', () => wait.wake())
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') wait.wake()
})

async function start({ hash, path }: ShellRoute): Promise<void> {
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
    for (const resolve of waiting) resolve(open)
    waiting = []
    model.state = 'connected'
    model.trying = false
    sample()
    if (first) {
      frame.addEventListener('load', () => {
        watchForms(hash)
        followFrame()
      })
      frame.src = sitePath(hash, frameId, path + location.search + location.hash)
    } else {
      // The page may have missed changes, or requests, while the tunnel was down.
      frame.contentWindow?.location.reload()
    }
    void reloadOnChange(open)

    while (!open.closed) await new Promise((resolve) => setTimeout(resolve, CLOSED_POLL_MS))
    open.close()
    tunnel = null
    formWatch.clear()
    model.state = 'disconnected'
    model.trying = true
    model.detail = 'reconnecting…'
    bar.update(model)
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
    model.state = first ? 'connecting' : 'disconnected'
    model.trying = false
    model.detail = retryText(waitMs)
    bar.update(model)
    await wait.sleep(waitMs)
    model.trying = true
    model.detail = first ? pathText(null) : 'reconnecting…'
    bar.update(model)
  }
}

/**
 * Hot reload: a folder provider pushes the paths that change on disk. A
 * provider with nothing to watch never opens the stream, and `events()`
 * fails when the tunnel closes.
 */
async function reloadOnChange(tunnel: Tunnel): Promise<void> {
  let events: TunnelEvents
  try {
    events = await tunnel.events()
  } catch {
    return
  }
  for (let stamp = 1; ; stamp++) {
    const change = await events.next()
    if (!change) return
    const { paths } = JSON.parse(change) as { paths: string[] }
    const doc = frame.contentDocument
    if (reloadPlan(paths) === 'styles' && doc) swapStylesheets(doc, stamp)
    else frame.contentWindow?.location.reload()
  }
}

/**
 * Keep the address bar on the page that the frame shows, so the URL is the
 * deep link to share and a refresh lands there. `replaceState`, not
 * `pushState`: the frame's own navigation already made the history entry.
 */
function followFrame(): void {
  const view = frame.contentWindow
  if (!view) return
  const sync = () => {
    const link = shellLinkFor(new URL(view.location.href))
    if (link && link !== location.pathname + location.search + location.hash) history.replaceState(null, '', link)
    document.title = view.document.title || 'agent-tunnel'
  }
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

/**
 * 1 frame id per tab, kept across a refresh: the history entries from before
 * the refresh name it, so Back after a refresh still finds this shell.
 * `sessionStorage` is per tab, so another tab gets its own id.
 */
function tabFrameId(): string {
  const key = `agent-tunnel-frame:${route?.hash}`
  const id = sessionStorage.getItem(key) ?? newFrameId()
  sessionStorage.setItem(key, id)
  return id
}

async function registerWorker(): Promise<void> {
  await navigator.serviceWorker.register('/sw.js', { scope: '/app/' })
  await navigator.serviceWorker.ready
}

/** Response body bytes from the wire, before decoding, since the last sample. */
let bytesSinceSample = 0

function sample(): void {
  if (tunnel && !tunnel.closed) {
    model.detail = pathText(tunnel.transport)
    model.ping = pingText(tunnel.rttMs ?? null)
  } else {
    model.ping = pingText(null)
  }
  model.bytesPerSecond = (bytesSinceSample * 1000) / SAMPLE_MS
  bytesSinceSample = 0
  bar.update(model)
}

async function answer(tunnel: Tunnel, request: FetchRequest, port: MessagePort): Promise<void> {
  const reply = (message: ShellReply, transfer: Transferable[] = []) => port.postMessage(message, transfer)
  let cancelled = false
  try {
    const { path, id } = splitAnswerId(request.path)
    // The page that a form post answered: kept for the frame that sent the form, and for it only.
    const response =
      id === null
        ? await tunnel.fetch(request.method, path, JSON.stringify(request.headers), request.body ? new Uint8Array(request.body) : null)
        : (answers.take(frameId, id) ?? textAnswer(GONE_STATUS, GONE_TEXT))
    port.onmessage = ({ data }: MessageEvent<WorkerSignal>) => {
      if (data.type === 'cancel') {
        cancelled = true
        response.cancel()
      }
    }
    reply({ type: 'head', status: response.status, headers: JSON.parse(response.headersJson) })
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
 * answer. A form that the rules in `forms.ts` do not take goes the browser's own way.
 * `form.submit()` fires no `submit` event, so it is wrapped too.
 */
function watchForms(hash: string): void {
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
    void sendForm(hash, view, plan, submitter ? new FormData(form, submitter) : new FormData(form))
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

async function sendForm(hash: string, view: Window, plan: { url: URL; enctype: string }, entries: FormData): Promise<void> {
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
  let method = 'POST'
  let path = siteRequest(plan.url)?.path ?? '/'
  try {
    for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
      const response = await tunnel.fetch(method, path, method === 'POST' ? headers : '[]', method === 'POST' ? bytes : null)
      const location = (JSON.parse(response.headersJson) as [string, string][]).find(([name]) => name.toLowerCase() === 'location')?.[1] ?? null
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
