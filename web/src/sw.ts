/// <reference lib="webworker" />
/**
 * Answers every fetch under `/app/_site/<hash>/` over the tunnel that the shell
 * page holds. See `messages.ts` for the protocol.
 */
import { isShellOf, siteRequest, type SiteRequest } from './route.ts'
import type { FetchRequest, OwnerQuery, ShellReply, WorkerSignal } from './messages.ts'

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
  if (!site) return
  // A frame URL opened as a page has no shell around it. The server sends it
  // to the shell link of the same path.
  if (event.request.destination === 'document') return
  event.respondWith(viaShell(event.request, site))
})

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
  return responseFrom(channel.port1, request.url)
}

/** Build a streamed `Response` from the shell's replies on `port`. */
function responseFrom(port: MessagePort, requestUrl: string): Promise<Response> {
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
          // Response that the worker builds has no URL of its own.
          const location = headers.get('location')
          if (location) headers.set('location', new URL(location, requestUrl).href)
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
