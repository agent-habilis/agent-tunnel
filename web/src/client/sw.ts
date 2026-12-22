/// <reference lib="webworker" />
/**
 * Answers every fetch under `/share/_site/<hash>/` over the tunnel that the shell
 * page holds. See `messages.ts` for the protocol.
 */
import { imagePage, pageKind, TEXT_PAGE_MAX_BYTES, textPage } from './utils/file-page/index.ts'
import {
  isForgetRequest,
  type FetchRequest,
  type OwnerQuery,
  type ShellReply,
  type StaleNotice,
  type WorkerSignal,
} from './utils/messages.ts'
import { contentType } from './utils/mime.ts'
import { frameUrlFor, isShellOf, siteLocation, siteRequest, type SiteRequest } from './utils/route/index.ts'

declare const self: ServiceWorkerGlobalScope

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
 * the shell that holds the frame is open, its tunnel answers. Else there is
 * no shell around it: the server sends it to the shell link of the same path.
 */
async function asPage(event: FetchEvent, site: SiteRequest): Promise<Response> {
  // Straight from the tunnel, not from the kept pages: a kept copy checked
  // after would tell the shell, and this tab would keep the old file.
  if (await ownerOf(site.hash, site.frame)) return viaShell(event.request, site)
  return fetch(event.request)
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
  const name = safeDecode(file)
  // An image needs nothing from the tunnel to show: its <img> asks for the file.
  if (opened && file !== '' && pageKind(contentType(name)) === 'image') return htmlPage(imagePage(name, file))
  const response = await kept(event, site, opened)
  if (!opened || pageKind(response.headers.get('content-type')) !== 'text' || !response.ok) return response
  const length = Number(response.headers.get('content-length') ?? Infinity)
  if (length > TEXT_PAGE_MAX_BYTES) return response
  return htmlPage(textPage(name, response.headers.get('content-type'), await response.text()))
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

function htmlPage(html: string): Response {
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } })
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
/** Bigger files go through, not kept: a video, or a large download. */
const KEPT_MAX_BYTES = 4 * 1024 * 1024
const KEPT_MAX_ENTRIES = 300

function keptKey({ hash, path }: SiteRequest): string {
  return `${self.location.origin}/agent-tunnel-kept/${hash}${path}`
}

/** A reload asks for the site as it is now: it skips the kept copy. */
const FRESH_MODES: readonly RequestCache[] = ['reload', 'no-cache', 'no-store']

/**
 * Share → how many times its kept pages were dropped (a forget). A write
 * that started before a forget holds bytes from before it: it is left out.
 * In memory only: a worker that the browser stops loses its writes with it.
 */
const forgets = new Map<string, number>()

const forgetCount = (hash: string) => forgets.get(hash) ?? 0

async function kept(event: FetchEvent, site: SiteRequest, opened: boolean): Promise<Response> {
  const { request } = event
  // The key is the share and the path alone, so an answer made for the one
  // who asked (a server behind `port`, with an Authorization) is not kept.
  if (request.method !== 'GET' || request.headers.has('range') || request.headers.has('authorization')) {
    return viaShell(request, site)
  }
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

/** Where a page is kept, and the share's forget count when its request began. */
type Keeping = { cache: Cache; key: string; hash: string; forgets: number }

/**
 * Worth keeping: a whole answer, not too big, and the same for every
 * request of its path. A compressed answer that the tunnel decoded has no
 * length: its bytes are counted as they are read.
 */
function mayKeep(response: Response): boolean {
  const length = Number(response.headers.get('content-length') ?? 0)
  return response.status === 200 && length <= KEPT_MAX_BYTES && !variesByRequest(response)
}

/**
 * A `Vary` on more than the encoding asked: the answer depends on who asks
 * (`Authorization`, `Cookie`, `*`), and the kept copy has 1 key for all.
 */
function variesByRequest(response: Response): boolean {
  const vary = response.headers.get('vary') ?? ''
  return vary
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .some((name) => name !== '' && name !== 'accept-encoding')
}

/** The bytes of `response`, or `null` past {@link KEPT_MAX_BYTES}. */
async function readCapped(response: Response): Promise<Uint8Array<ArrayBuffer> | null> {
  const reader = response.body?.getReader()
  if (!reader) return new Uint8Array()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > KEPT_MAX_BYTES) {
      // Not awaited: this body is 1 branch of a clone, and the cancel of a
      // branch settles only when the other branch is read to its end or
      // cancelled too.
      void reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.length
  }
  return bytes
}

async function keep({ cache, key, hash, forgets }: Keeping, bytes: Uint8Array<ArrayBuffer>, from: Response): Promise<void> {
  // The share's pages were dropped since the request began: these bytes are from before.
  if (forgetCount(hash) !== forgets) return
  // Without Vary: the key names the file, and a Vary keeps 1 copy per encoding asked.
  const headers = new Headers(from.headers)
  headers.delete('vary')
  await cache.put(key, new Response(bytes, { status: from.status, headers }))
  const keys = await cache.keys()
  // Insertion order: the oldest go first.
  for (const old of keys.slice(0, Math.max(0, keys.length - KEPT_MAX_ENTRIES))) await cache.delete(old)
}

/** Keep `response` if it fits. */
async function keepIfFits(at: Keeping, response: Response): Promise<void> {
  const bytes = await readCapped(response)
  if (bytes) await keep(at, bytes, response)
}

/** The kept copy was used: get the page anew, and if it changed, keep the new one and show it. */
async function recheck(request: Request, site: SiteRequest, at: Keeping, old: Response, opened: boolean): Promise<void> {
  let fresh: Response
  try {
    fresh = await viaShell(request, site)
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

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i])
}

/** The shell's files changed on disk: drop the share's kept pages, then say so on the port. */
self.addEventListener('message', (event) => {
  if (!isForgetRequest(event.data)) return
  const { hash } = event.data
  const prefix = `${self.location.origin}/agent-tunnel-kept/${hash}/`
  const port = event.ports[0]
  // First, and in this turn: a write that is under way sees it before it stores.
  forgets.set(hash, forgetCount(hash) + 1)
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

async function viaShell(request: Request, { hash, frame, path }: SiteRequest): Promise<Response> {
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
  return responseFrom(channel.port1, request.url, { hash, frame })
}

/** Build a streamed `Response` from the shell's replies on `port`. */
function responseFrom(port: MessagePort, requestUrl: string, site: Pick<SiteRequest, 'hash' | 'frame'>): Promise<Response> {
  return new Promise((resolve, reject) => {
    let body: ReadableStreamDefaultController<Uint8Array> | null = null
    const timer = setTimeout(() => {
      port.close()
      reject(new Error('the provider did not answer in time'))
    }, HEAD_TIMEOUT_MS)

    port.onmessage = ({ data }: MessageEvent<ShellReply>) => {
      switch (data.type) {
        case 'head': {
          clearTimeout(timer)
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
