/**
 * The rules of the kept pages (sw.ts): which request goes around them, which
 * answer is kept, and how it is stored. Apart from the worker, which a test
 * cannot load: nothing here needs its globals.
 */

/** Bigger files go through, not kept: a video, or a large download. */
export const KEPT_MAX_BYTES = 4 * 1024 * 1024
export const KEPT_MAX_ENTRIES = 300

/**
 * A request that the kept pages do not answer: not a GET, a part of a file,
 * or one with an Authorization. The key is the share and the path alone, so
 * an answer made for the one who asked (a server behind `port`) is not kept.
 */
export function goesAround(request: Request): boolean {
  return request.method !== 'GET' || request.headers.has('range') || request.headers.has('authorization')
}

/**
 * Share → how many times its kept pages were dropped (a forget). A write
 * that started before a forget holds bytes from before it: it is left out.
 * In memory only: a worker that the browser stops loses its writes with it.
 */
const forgets = new Map<string, number>()

export const forgetCount = (hash: string) => forgets.get(hash) ?? 0

/** The share's kept pages are dropped now: a write that is under way sees it before it stores. */
export function forget(hash: string): void {
  forgets.set(hash, forgetCount(hash) + 1)
}

/** Where a page is kept, and the share's forget count when its request began. */
export type Keeping = { cache: Pick<Cache, 'put' | 'keys' | 'delete'>; key: string; hash: string; forgets: number }

/**
 * Worth keeping: a whole answer, not too big, and the same for every
 * request of its path. A compressed answer that the tunnel decoded has no
 * length: its bytes are counted as they are read.
 */
export function mayKeep(response: Response): boolean {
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
export async function readCapped(response: Response): Promise<Uint8Array<ArrayBuffer> | null> {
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

export async function keep(
  { cache, key, hash, forgets }: Keeping,
  bytes: Uint8Array<ArrayBuffer>,
  from: Response,
): Promise<void> {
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
export async function keepIfFits(at: Keeping, response: Response): Promise<void> {
  const bytes = await readCapped(response)
  if (bytes) await keep(at, bytes, response)
}

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i])
}
