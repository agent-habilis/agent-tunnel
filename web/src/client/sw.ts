/// <reference lib="webworker" />
/**
 * Answers every fetch under `/share/_site/<hash>/` over the tunnel that the shell
 * page holds. See `messages.ts` for the protocol.
 */
import { imagePage, markdownPage, pageKind, TEXT_PAGE_MAX_BYTES, textPage } from './utils/file-page/index.ts'
import { FALLBACK_HASH } from './utils/markdown/assets/index.ts'
import {
  forget,
  forgetCount,
  goesAround,
  keep,
  keepIfFits,
  mayKeep,
  readCapped,
  sameBytes,
  type Keeping,
} from './utils/kept/index.ts'
import { isDownload, isMarkdown, isMarkdownName } from './utils/markdown/kind/index.ts'
import {
  isForgetRequest,
  type FetchRequest,
  type OwnerQuery,
  type ShellReply,
  type StaleNotice,
  type WorkerSignal,
} from './utils/messages.ts'
import { contentType } from './utils/mime.ts'
import {
  fileName,
  frameUrlFor,
  isShellOf,
  shellLinkFor,
  siteLocation,
  siteRequest,
  type SiteRequest,
} from './utils/route/index.ts'

declare const self: ServiceWorkerGlobalScope
/** The files of this build's Markdown renderer, from the build. */
declare const MARKDOWN_FILES: readonly string[]

/** How long to wait for the head before the fetch fails. */
const HEAD_TIMEOUT_MS = 30_000
/** How long a shell has to say that it owns a frame. */
const OWNER_TIMEOUT_MS = 2_000

/**
 * Frame id → the search for the shell that holds the frame. The promise is
 * stored, not its result, so the requests of 1 page load share 1 search.
 */
const owners = new Map<string, Promise<Client | null>>()

// Without these, the first load after an update gets the old worker, or none.
self.addEventListener('install', () => {
  void self.skipWaiting()
})
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin) return
  // Ours, though a frame's page asks: the renderer of its Markdown.
  if (MARKDOWN_FILES.includes(url.pathname)) return
  const site = siteRequest(url)
  if (site) {
    if (event.request.destination === 'document') {
      event.respondWith(asPage(event, site))
      return
    }
    event.respondWith(answer(event, site))
    return
  }
  // A root-absolute URL from the shared site, `/api/x`: it left the frame
  // prefix, but its client is the frame. A navigation has no client yet:
  // the server sends it below the frame by its referrer.
  if (event.clientId && event.request.mode !== 'navigate') {
    event.respondWith(fromClient(event.request, url, event.clientId))
  }
})

/**
 * A frame URL opened as a page of its own, as a listing opens each file
 * (and iOS draws a PDF in a frame as an image of its first page). The tab
 * gets the file itself, so the browser shows it as it shows any file. While
 * the shell that holds the frame is open, its tunnel answers. Else there is no
 * shell around it: the server sends it to the shell link of the same path.
 * A Markdown file is sent there in either case: its own shell gives the tab a
 * tunnel and the floating status, and it works on when the listing's tab goes.
 * One known by its name is sent at once, with nothing asked for first.
 */
async function asPage(event: FetchEvent, site: SiteRequest): Promise<Response> {
  const { request } = event
  const whole = request.method === 'GET' && !request.headers.has('range')
  // A fragment the address has is kept over a redirect.
  const toShell = () => Response.redirect(shellLinkFor(new URL(request.url))!, 302)
  if (whole && isMarkdownName(fileName(site.path))) return toShell()
  // Straight from the tunnel, not from the kept pages: a kept copy checked
  // after would tell the shell, and this tab would keep the old file.
  if (!(await ownerOf(site.hash, site.frame))) return fetch(event.request)
  const response = await viaShell(request, site)
  // A form post, or a request for a part of the file, gets what the server says.
  if (!whole) return response
  if ((await markdownText(fileName(site.path), response)) === null) return response
  void response.body?.cancel()
  return toShell()
}

/** The bytes of a `response` that shows rendered, or `null` where the file itself is the answer. */
async function markdownText(name: string, response: Response): Promise<Uint8Array | null> {
  // 200 only: a 206 is a part of the file.
  if (response.status !== 200 || !isMarkdown(name, response.headers.get('content-type'))) return null
  // A download stays one.
  if (isDownload(response.headers.get('content-disposition'))) return null
  // Counted as it is read: an answer that came compressed says no length.
  return readCapped(response.clone(), TEXT_PAGE_MAX_BYTES)
}

/** The page that shows `response` rendered, or `null` where the file itself is the answer. */
async function markdownAnswer(name: string, response: Response): Promise<Response | null> {
  const bytes = await markdownText(name, response)
  if (!bytes) return null
  void response.body?.cancel()
  return htmlPage(markdownPage(name, new TextDecoder().decode(bytes)), markdownPolicy())
}

// ---------------------------------------------------------------- the answer

/**
 * 1 request of the shared site, from the frame. A file the frame opens is
 * shown dark: an image or a text file gets a page of its own (file-page). A
 * GET comes from the kept pages when it can, and is checked over the tunnel
 * after.
 */
async function answer(event: FetchEvent, site: SiteRequest): Promise<Response> {
  const { request } = event
  const url = new URL(request.url)
  const opened = request.mode === 'navigate' && request.method === 'GET'
  const file = url.pathname.split('/').at(-1) ?? ''
  const name = fileName(url.pathname)
  // An image needs nothing from the tunnel to show: its <img> asks for the file.
  if (opened && file !== '' && pageKind(contentType(name)) === 'image') return htmlPage(imagePage(name, file))
  const response = await kept(event, site, opened)
  if (!opened) return response
  // A file to save stays as it is: in a page of ours it would only show.
  if (isDownload(response.headers.get('content-disposition'))) return response
  const page = await markdownAnswer(name, response)
  if (page) return page
  const type = response.headers.get('content-type')
  if (!response.ok || pageKind(type) !== 'text') return response
  const length = Number(response.headers.get('content-length') ?? Infinity)
  if (length > TEXT_PAGE_MAX_BYTES) return response
  return htmlPage(textPage(name, type, await response.text()))
}

/**
 * What a rendered file may do: run the files of our renderer, and show images
 * from anywhere. Nothing else, whatever got past the sanitizer.
 */
function markdownPolicy(): Record<string, string> {
  const scripts = MARKDOWN_FILES.map((file) => `${self.location.origin}${file}`).join(' ')
  return {
    'content-security-policy': [
      "default-src 'none'",
      `script-src ${scripts} '${FALLBACK_HASH}'`,
      // The parser.
      `worker-src ${scripts}`,
      "style-src 'unsafe-inline'",
      // A formula's.
      `font-src ${scripts}`,
      // A diagram is an image made in the page.
      "img-src 'self' data: blob: https: http:",
      "base-uri 'none'",
      "form-action 'none'",
      "object-src 'none'",
    ].join('; '),
  }
}

function htmlPage(html: string, more: Record<string, string> = {}): Response {
  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-cache',
      // The page's address holds the share's hash: no other host gets it.
      'referrer-policy': 'no-referrer',
      ...more,
    },
  })
}

// ---------------------------------------------------------------- the kept pages

/**
 * What the frame has loaded, kept for Back: a page shows at once, not after
 * a trip through the tunnel, and the frame has no gap between 2 pages for a
 * flash. Cache Storage, not memory: the browser stops an idle worker, and
 * Back can come minutes later. By share and path, not by frame, so a reload
 * of the shell finds them too. Each is checked over the tunnel after it is
 * used; a page that changed is kept anew, and the shell shows it again.
 */
const KEPT = 'agent-tunnel-kept-v1'

function keptKey({ hash, path }: SiteRequest): string {
  return `${self.location.origin}/agent-tunnel-kept/${hash}${path}`
}

/** A reload asks for the site as it is now: it skips the kept copy. */
const FRESH_MODES: readonly RequestCache[] = ['reload', 'no-cache', 'no-store']

async function kept(event: FetchEvent, site: SiteRequest, opened: boolean): Promise<Response> {
  const { request } = event
  if (goesAround(request)) return viaShell(request, site)
  const cache = await caches.open(KEPT)
  const key = keptKey(site)
  const at: Keeping = { cache, key, hash: site.hash, forgets: forgetCount(site.hash) }
  const hit = FRESH_MODES.includes(request.cache) ? undefined : await cache.match(key)
  if (hit) {
    event.waitUntil(recheck(request, site, at, hit.clone(), opened))
    return hit
  }
  const response = await viaShell(request, site)
  if (mayKeep(response)) event.waitUntil(keepIfFits(at, response.clone()))
  return response
}

/** The kept copy was used: get the page anew, and if it changed, keep the new one and show it. */
async function recheck(request: Request, site: SiteRequest, at: Keeping, old: Response, opened: boolean): Promise<void> {
  let fresh: Response
  try {
    // Also once the person has left the page: the next visit is shown this copy.
    fresh = await viaShell(request, site, null)
  } catch {
    // Offline for now: the kept copy stands.
    return
  }
  const after = mayKeep(fresh) ? await readCapped(fresh.clone()) : null
  let changed = true
  if (after) {
    changed = !sameBytes(new Uint8Array(await old.arrayBuffer()), after)
    if (changed) await keep(at, after, fresh)
  } else {
    await at.cache.delete(at.key)
  }
  await fresh.body?.cancel()
  if (!changed || !opened) return
  const shell = await ownerOf(site.hash, site.frame)
  const notice: StaleNotice = { type: 'stale', url: request.url }
  shell?.postMessage(notice)
}

/** The shell's files changed on disk: drop the share's kept pages, then say so on the port. */
self.addEventListener('message', (event) => {
  if (!isForgetRequest(event.data)) return
  const { hash } = event.data
  const prefix = `${self.location.origin}/agent-tunnel-kept/${hash}/`
  const port = event.ports[0]
  // First, and in this turn: a write that is under way sees it before it stores.
  forget(hash)
  event.waitUntil(
    (async () => {
      const cache = await caches.open(KEPT)
      for (const request of await cache.keys()) if (request.url.startsWith(prefix)) await cache.delete(request)
      port?.postMessage(true)
    })(),
  )
})

/** Client id → its URL. A client keeps its URL for life: a navigation makes a new client. */
const clientUrls = new Map<string, string>()

async function fromClient(request: Request, url: URL, clientId: string): Promise<Response> {
  let clientUrl = clientUrls.get(clientId)
  if (clientUrl === undefined) {
    clientUrl = (await self.clients.get(clientId))?.url
    if (clientUrl) clientUrls.set(clientId, clientUrl)
  }
  const target = frameUrlFor(url, clientUrl)
  const site = target && siteRequest(new URL(target))
  return site ? viaShell(request, site) : fetch(request)
}

/**
 * The shell that holds the frame. The cache is only a shortcut: a worker that
 * the browser stopped when idle starts empty, and asks again.
 */
async function ownerOf(hash: string, frame: string): Promise<Client | null> {
  const search = owners.get(frame)
  // A closed shell leaves its client id behind: look it up again.
  const owner = search && (await search)
  if (owner && (await self.clients.get(owner.id))) return owner
  const next = findOwner(hash, frame)
  owners.set(frame, next)
  const found = await next
  if (!found) owners.delete(frame)
  return found
}

async function findOwner(hash: string, frame: string): Promise<Client | null> {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const shells = windows.filter((client) => isShellOf(client.url, hash))
  const answers = await Promise.all(shells.map((shell) => owns(shell, frame)))
  return shells.find((_, i) => answers[i]) ?? null
}

function owns(shell: Client, frame: string): Promise<boolean> {
  return new Promise((resolve) => {
    const channel = new MessageChannel()
    const timer = setTimeout(() => resolve(false), OWNER_TIMEOUT_MS)
    channel.port1.onmessage = (event) => {
      clearTimeout(timer)
      resolve(event.data === true)
    }
    const query: OwnerQuery = { type: 'owner', frame }
    shell.postMessage(query, [channel.port2])
  })
}

/** `signal`: ends the wait for an answer that nobody needs any more. */
async function viaShell(
  request: Request,
  { hash, frame, path }: SiteRequest,
  signal: AbortSignal | null = request.signal,
): Promise<Response> {
  const shell = await ownerOf(hash, frame)
  if (!shell) {
    return new Response('The tunnel page is not open. Open the link again.', { status: 503 })
  }

  const body = request.method === 'GET' || request.method === 'HEAD' ? null : await request.arrayBuffer()
  const message: FetchRequest = {
    type: 'fetch',
    hash,
    method: request.method,
    path,
    headers: [...request.headers],
    body,
  }
  const channel = new MessageChannel()
  shell.postMessage(message, body ? [channel.port2, body] : [channel.port2])
  return responseFrom(channel.port1, request.url, { hash, frame }, signal)
}

/** Build a streamed `Response` from the shell's replies on `port`. */
function responseFrom(
  port: MessagePort,
  requestUrl: string,
  site: Pick<SiteRequest, 'hash' | 'frame'>,
  signal: AbortSignal | null,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    let body: ReadableStreamDefaultController<Uint8Array> | null = null
    // Before the head: the shell does not send the request again for nobody.
    const giveUp = (reason: Error) => {
      clearTimeout(timer)
      const cancel: WorkerSignal = { type: 'cancel' }
      port.postMessage(cancel)
      port.close()
      reject(reason)
    }
    const timer = setTimeout(() => giveUp(new Error('the provider did not answer in time')), HEAD_TIMEOUT_MS)
    const left = () => giveUp(new Error('the page does not wait for the answer any more'))
    signal?.addEventListener('abort', left, { once: true })
    if (signal?.aborted) left()

    port.onmessage = ({ data }: MessageEvent<ShellReply>) => {
      switch (data.type) {
        case 'head': {
          clearTimeout(timer)
          signal?.removeEventListener('abort', left)
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              body = controller
            },
            cancel() {
              const signal: WorkerSignal = { type: 'cancel' }
              port.postMessage(signal)
              port.close()
            },
          })
          const headers = new Headers(data.headers)
          // A relative `location` resolves against the request URL here: a
          // Response that the worker builds has no URL of its own. A
          // root-absolute one is below the site root, so below the frame.
          const location = headers.get('location')
          if (location) headers.set('location', new URL(siteLocation(location, site), requestUrl).href)
          const nullBody = data.status === 204 || data.status === 304 || (data.status >= 300 && data.status < 400)
          resolve(new Response(nullBody ? null : stream, { status: data.status, headers }))
          break
        }
        case 'chunk':
          body?.enqueue(data.bytes)
          break
        case 'end':
          body?.close()
          port.close()
          break
        case 'error':
          clearTimeout(timer)
          if (body) body.error(new Error(data.message))
          else reject(new Error(data.message))
          port.close()
          break
      }
    }
  })
}
