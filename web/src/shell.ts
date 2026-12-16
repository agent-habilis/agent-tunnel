/**
 * The shell page at `/app/<hash>/<path>`. It holds the tunnel, draws the status bar,
 * and shows the shared site in an iframe. The service worker sends each fetch
 * of the iframe here, because a worker has no WebRTC.
 */
import { Tunnel, type TunnelEvents, type TunnelResponse } from '../../crates/agent-tunnel-wasm/dist/agent_tunnel_wasm.js'

import { mountBar, pathText, SAMPLE_MS, type BarModel } from './bar.ts'
import {
  ANSWER_TTL_MS,
  AnswerStore,
  formBody,
  formHeaders,
  GONE_STATUS,
  GONE_TEXT,
  type ClientHints,
  interceptPlan,
  MAX_REDIRECTS,
  nextStep,
  splitAnswerId,
  withAnswerId,
} from './forms.ts'
import { isFetchRequest, isOwnerQuery, type FetchRequest, type ShellReply, type WorkerSignal } from './messages.ts'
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
  detail: pathText(null, null),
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

async function start({ hash, path }: ShellRoute): Promise<void> {
  const [, tunnel] = await Promise.all([registerWorker(), loadWasm().then(() => Tunnel.connect(hash))])

  navigator.serviceWorker.addEventListener('message', (event) => {
    if (isFetchRequest(event.data) && event.data.hash === hash && event.ports[0]) {
      void answer(tunnel, event.data, event.ports[0])
    }
  })

  model.state = 'connected'
  sample(tunnel)
  setInterval(() => sample(tunnel), SAMPLE_MS)
  frame.addEventListener('load', () => {
    watchForms(tunnel, hash)
    followFrame()
  })
  frame.src = sitePath(hash, frameId, path + location.search + location.hash)
  void reloadOnChange(tunnel)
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

function sample(tunnel: Tunnel): void {
  if (tunnel.closed) {
    model.state = 'disconnected'
    model.detail = pathText(null, null)
  } else {
    model.detail = pathText(tunnel.transport, tunnel.rttMs ?? null)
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
function watchForms(tunnel: Tunnel, hash: string): void {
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
    void sendForm(tunnel, hash, view, plan, submitter ? new FormData(form, submitter) : new FormData(form))
    return true
  }
  doc.addEventListener('submit', (event) => {
    if (event.defaultPrevented) return
    if (post(event.target as HTMLFormElement, (event as SubmitEvent).submitter)) event.preventDefault()
  })
  const submit = view.HTMLFormElement.prototype.submit
  view.HTMLFormElement.prototype.submit = function (this: HTMLFormElement) {
    if (!post(this, null)) submit.call(this)
  }
}

async function sendForm(tunnel: Tunnel, hash: string, view: Window, plan: { url: URL; enctype: string }, entries: FormData): Promise<void> {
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
