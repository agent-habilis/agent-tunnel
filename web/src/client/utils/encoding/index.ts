/**
 * Content codings: which responses to compress, and with what. The same
 * rules as `crates/agent-tunnel/src/encoding.rs`; `fixtures/encoding-cases.json`
 * is the spec of both.
 */
import type { Reply } from '../site/index.ts'

export type Coding = 'br' | 'gzip'

/** A smaller body gains less than the framing of a compressed one costs. */
export const MIN_LENGTH = 1024

/** A q-value of RFC 9110 §12.4.2: at most 3 decimals, from 0 to 1. */
const QVALUE = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/

/**
 * The coding from `offer` that `accept` (an Accept-Encoding value) weighs
 * highest, the earlier in `offer` on a tie; `null` for no coding. No header
 * means identity: a client that sends nothing gets no compression.
 */
export function negotiate(accept: string | null, offer: readonly Coding[]): Coding | null {
  if (!accept) return null
  const weights = new Map<string, number>()
  for (const item of accept.split(',')) {
    const [name, ...params] = item.split(';').map((part) => part.trim().toLowerCase())
    if (!name) continue
    let weight = 1
    for (const param of params) {
      const [key, value] = param.split('=').map((part) => part.trim())
      if (key !== 'q') continue
      weight = value !== undefined && QVALUE.test(value) ? Number(value) : Number.NaN
    }
    if (!Number.isNaN(weight)) weights.set(name === 'x-gzip' ? 'gzip' : name, weight)
  }
  let best: Coding | null = null
  let bestWeight = 0
  for (const coding of offer) {
    const weight = weights.get(coding) ?? weights.get('*') ?? 0
    if (weight > bestWeight) [best, bestWeight] = [coding, weight]
  }
  return best
}

/**
 * Compress only a full 200 body to a GET, of a type that is not compressed
 * already. `length` is `null` when the length is not known.
 */
export function eligible(method: string, status: number, type: string, length: number | null): boolean {
  if (method !== 'GET' || status !== 200) return false
  if (length !== null && length < MIN_LENGTH) return false
  return compressible(type)
}

function compressible(type: string): boolean {
  const essence = type.split(';')[0]!.trim().toLowerCase()
  return (
    essence.startsWith('text/') ||
    essence.endsWith('+json') ||
    essence.endsWith('+xml') ||
    ['application/javascript', 'application/json', 'application/xml', 'application/wasm'].includes(essence)
  )
}

const header = (headers: readonly [string, string][], name: string) =>
  headers.find(([key]) => key.toLowerCase() === name)?.[1] ?? null

/**
 * The reply of a browser provider, gzipped if the request accepts gzip and
 * the reply is eligible. Gzip only: the browser has no brotli encoder.
 */
export function gzipReply(method: string, request: readonly [string, string][], reply: Reply): Reply {
  const length = header(reply.headers, 'content-length')
  const type = header(reply.headers, 'content-type') ?? ''
  if (!eligible(method, reply.status, type, length === null ? null : Number(length))) return reply
  const headers: [string, string][] = [...reply.headers, ['vary', 'accept-encoding']]
  if (!reply.body || !negotiate(header(request, 'accept-encoding'), ['gzip'])) return { ...reply, headers }
  return {
    status: reply.status,
    headers: [...headers.filter(([key]) => key.toLowerCase() !== 'content-length'), ['content-encoding', 'gzip']],
    body: reply.body.pipeThrough(new CompressionStream('gzip')),
  }
}
