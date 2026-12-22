/**
 * The answer to 1 request, from a {@link FileSource}. The same rules as
 * `crates/agent-tunnel/src/site.rs`, so a site behaves the same from either
 * provider.
 */
import { renderListing } from '../listing/index.ts'
import { contentType } from '../mime.ts'
import type { FileSource } from '../sources.ts'

/**
 * A file or listing reply says how the share reads it: `live` (at request time) or
 * `snapshot`. The viewer's status shows it. The native provider sends it too.
 */
export const MODE_HEADER = 'x-agent-tunnel-mode'

export type Reply = {
  status: number
  headers: [string, string][]
  body: ReadableStream<Uint8Array<ArrayBuffer>> | null
}

export async function answer(
  source: FileSource,
  method: string,
  path: string,
  headers: readonly [string, string][] = [],
): Promise<Reply> {
  if (method !== 'GET' && method !== 'HEAD') return fixed(405, 'method not allowed', [['allow', 'GET, HEAD']])
  const bare = requestPath(path)
  const segments = safeSegments(bare)
  if (!segments) return fixed(400, 'bad path')

  let entry = await source.resolve(segments)
  if (entry?.kind === 'dir') {
    // A folder URL without its slash would resolve the relative links of its
    // index.html 1 level too high.
    if (!bare.endsWith('/')) return redirectToSlash(path, bare)
    // The viewer walks a folder by its listings to zip it, also below a
    // folder that has its own page.
    if (asksListing(path)) return listing(source, method, segments)
    // Picked files are always listed: no index.html stands for them.
    entry = source.picks ? null : await source.resolve([...segments, 'index.html'])
    if (!entry) return listing(source, method, segments)
  }
  if (entry?.kind !== 'file') return fixed(404, 'not found')

  const { file } = entry
  const range = method === 'GET' ? requestedRange(headers, file.size) : null
  if (range === 'unsatisfiable') {
    return fixed(416, 'range not satisfiable', [['content-range', `bytes */${file.size}`]])
  }
  const [start, end] = range ?? [0, file.size - 1]
  return {
    status: range ? 206 : 200,
    headers: [
      ['content-type', contentType(file.name)],
      ['content-length', String(end - start + 1)],
      ...(range ? [['content-range', `bytes ${start}-${end}/${file.size}`] as [string, string]] : []),
      ['accept-ranges', 'bytes'],
      ['cache-control', 'no-cache'],
      [MODE_HEADER, source.live ? 'live' : 'snapshot'],
    ],
    body: method === 'HEAD' ? null : file.slice(start, end + 1).stream(),
  }
}

/**
 * The inclusive byte range that a request asks for, by RFC 9110 § 14. `null`
 * means the whole file: no range, a malformed one, several ranges, or an
 * `If-Range`, which can never match because no reply carries a validator.
 */
function requestedRange(headers: readonly [string, string][], size: number): [number, number] | 'unsatisfiable' | null {
  const find = (name: string) => headers.find(([key]) => key.toLowerCase() === name)?.[1]
  const value = find('range')
  if (value === undefined || find('if-range') !== undefined) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim())
  if (!match || (match[1] === '' && match[2] === '')) return null
  if (match[1] === '') {
    const suffix = Number(match[2])
    if (suffix === 0 || size === 0) return 'unsatisfiable'
    return [Math.max(0, size - suffix), size - 1]
  }
  const start = Number(match[1])
  const end = match[2] === '' ? Infinity : Number(match[2])
  if (end < start) return null
  if (start >= size) return 'unsatisfiable'
  return [start, Math.min(end, size - 1)]
}

/** The page for a folder with no `index.html`. */
async function listing(source: FileSource, method: string, segments: string[]): Promise<Reply> {
  const entries = await source.list(segments)
  if (!entries) return fixed(404, 'not found')
  const folder = segments.length === 0 ? '/' : `/${segments.join('/')}/`
  const bytes = new TextEncoder().encode(renderListing(folder, entries, { dotNames: source.picks }))
  return {
    status: 200,
    headers: [
      ['content-type', 'text/html; charset=utf-8'],
      ['content-length', String(bytes.length)],
      ['cache-control', 'no-cache'],
      [MODE_HEADER, source.live ? 'live' : 'snapshot'],
    ],
    body: method === 'HEAD' ? null : new Blob([bytes]).stream(),
  }
}

/** The query that asks a folder for its listing, even with an `index.html`. */
export const LISTING_QUERY = 'agent-tunnel-listing'

function asksListing(path: string): boolean {
  const withoutFragment = path.split('#', 1)[0] ?? ''
  const mark = withoutFragment.indexOf('?')
  // All of it after the first `?`: a query may hold a `?` of its own.
  return (
    mark !== -1 &&
    withoutFragment
      .slice(mark + 1)
      .split('&')
      .includes(LISTING_QUERY)
  )
}

/** The path without its query or fragment. */
function requestPath(path: string): string {
  return path.split(/[?#]/, 1)[0] ?? ''
}

/** The decoded segments below the root, or `null` if the path leaves it. */
function safeSegments(path: string): string[] | null {
  if (!path.startsWith('/')) return null
  let decoded: string
  try {
    decoded = decodeURIComponent(path)
  } catch {
    return null
  }
  const segments: string[] = []
  for (const segment of decoded.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..' || segment.includes('\0') || segment.includes('\\')) return null
    segments.push(segment)
  }
  return segments
}

/** A relative location, so it stays right below any mount prefix. */
function redirectToSlash(path: string, bare: string): Reply {
  const last = bare.split('/').at(-1) ?? ''
  return fixed(301, 'moved', [['location', `${last}/${path.slice(bare.length)}`]])
}

function fixed(status: number, text: string, headers: [string, string][] = []): Reply {
  const bytes = new TextEncoder().encode(text)
  return {
    status,
    headers: [...headers, ['content-type', 'text/plain; charset=utf-8'], ['content-length', String(bytes.length)]],
    body: new Blob([bytes]).stream(),
  }
}
