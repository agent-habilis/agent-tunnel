import { expect, test } from 'bun:test'

import {
  forget,
  forgetCount,
  goesAround,
  keep,
  keepIfFits,
  KEPT_MAX_BYTES,
  mayKeep,
  readCapped,
  sameBytes,
  type Keeping,
} from './index.ts'

const URL_OF = 'https://agent-tunnel.net/share/_site/h/f/api/me'
/** A key as the worker makes them: a URL. */
const KEY = 'https://agent-tunnel.net/agent-tunnel-kept/h/page'

/** A cache that holds what was put, in order. */
function fakeCache(): { cache: Keeping['cache']; stored: Map<string, Response> } {
  const stored = new Map<string, Response>()
  const cache: Keeping['cache'] = {
    put: async (key, response) => void stored.set(String(key), response),
    keys: async () => [...stored.keys()].map((key) => new Request(key)),
    delete: async (key) => stored.delete(typeof key === 'string' ? key : (key as Request).url),
  }
  return { cache, stored }
}

/** A body of `bytes` bytes with no length, as the tunnel gives a decoded answer. */
function unsized(bytes: number): Response {
  const chunk = new Uint8Array(64 * 1024)
  let left = bytes
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (left <= 0) return controller.close()
      controller.enqueue(chunk.subarray(0, Math.min(chunk.length, left)))
      left -= chunk.length
    },
  })
  return new Response(body)
}

/** `work`, or a failure after `ms`: a promise that never settles fails the test, not the run. */
function within<T>(ms: number, work: Promise<T>): Promise<T> {
  return Promise.race([
    work,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`still pending after ${ms} ms`)), ms)),
  ])
}

test('a request with an Authorization, a range, or not a GET goes around the kept pages', () => {
  expect(goesAround(new Request(URL_OF))).toBe(false)
  expect(goesAround(new Request(URL_OF, { headers: { authorization: 'Bearer t' } }))).toBe(true)
  expect(goesAround(new Request(URL_OF, { headers: { range: 'bytes=0-1' } }))).toBe(true)
  expect(goesAround(new Request(URL_OF, { method: 'POST', body: 'x' }))).toBe(true)
})

test('an answer that varies by who asks is not kept; by the encoding alone, it is', () => {
  const answer = (vary?: string, status = 200) => new Response('me', { status, headers: vary === undefined ? {} : { vary } })
  expect(mayKeep(answer())).toBe(true)
  expect(mayKeep(answer('Accept-Encoding'))).toBe(true)
  expect(mayKeep(answer('Authorization'))).toBe(false)
  expect(mayKeep(answer('accept-encoding, Cookie'))).toBe(false)
  expect(mayKeep(answer('*'))).toBe(false)
  expect(mayKeep(answer(undefined, 404))).toBe(false)
  expect(mayKeep(new Response('big', { headers: { 'content-length': String(KEPT_MAX_BYTES + 1) } }))).toBe(false)
})

test('a body past the cap reads as null, and does not wait for the other branch of its clone', async () => {
  const response = unsized(KEPT_MAX_BYTES + 1024 * 1024)
  // The page holds `response` and has not read it: the cancel of the clone's branch cannot settle yet.
  expect(await within(2000, readCapped(response.clone()))).toBeNull()
  // The page's own branch is whole.
  expect((await response.bytes()).length).toBe(KEPT_MAX_BYTES + 1024 * 1024)
})

test('a body under the cap reads whole', async () => {
  const bytes = await readCapped(unsized(100_000))
  expect(bytes?.length).toBe(100_000)
  expect((await readCapped(new Response(null)))?.length).toBe(0)
})

test('a kept answer is stored without its Vary', async () => {
  const { cache, stored } = fakeCache()
  const at: Keeping = { cache, key: KEY, hash: 'kept-plain', forgets: forgetCount('kept-plain') }
  await keepIfFits(at, new Response('page', { headers: { vary: 'Accept-Encoding', 'content-type': 'text/html' } }))
  expect(await stored.get(KEY)!.text()).toBe('page')
  expect(stored.get(KEY)!.headers.get('vary')).toBeNull()
  expect(stored.get(KEY)!.headers.get('content-type')).toBe('text/html')
})

test('a write that began before a forget is left out; one that began after is stored', async () => {
  const { cache, stored } = fakeCache()
  const hash = 'kept-forget'
  const before: Keeping = { cache, key: KEY, hash, forgets: forgetCount(hash) }
  forget(hash)
  await keep(before, new TextEncoder().encode('old'), new Response(null))
  expect(stored.has(KEY)).toBe(false)
  // Another share's forget changes nothing here.
  forget('kept-other')
  const after: Keeping = { cache, key: KEY, hash, forgets: forgetCount(hash) }
  await keep(after, new TextEncoder().encode('new'), new Response(null))
  expect(await stored.get(KEY)!.text()).toBe('new')
})

test('the same bytes, or not', () => {
  const bytes = (text: string) => new TextEncoder().encode(text)
  expect(sameBytes(bytes('abc'), bytes('abc'))).toBe(true)
  expect(sameBytes(bytes('abc'), bytes('abd'))).toBe(false)
  expect(sameBytes(bytes('abc'), bytes('ab'))).toBe(false)
})
