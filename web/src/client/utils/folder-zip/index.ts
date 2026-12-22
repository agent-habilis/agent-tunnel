/**
 * The Download of a folder, made in the viewer: walk the folder through its
 * listing pages, fetch each file through the tunnel, and zip them (utils/zip).
 * The provider does nothing new: it serves the listings and the files it
 * serves anyway, with 1 query that asks a folder for its listing even when it
 * has its own page ({@link LISTING_QUERY}).
 */
import { LISTING_QUERY } from '../site/index.ts'
import { zip, type ZipEntry } from '../zip/index.ts'

/** 1 row of a listing page: a folder or a file of it. */
export type ListingRow = { href: string; dir: boolean; modified: Date | null }

/** How far a download is: files fetched, of how many. */
export type ZipProgress = { done: number; total: number }

/** A fetch of 1 URL of the shared site: the frame's own `fetch`, so its worker answers it through the tunnel. */
export type SiteFetch = (url: string, init: { signal: AbortSignal; cache: 'no-cache' }) => Promise<Response>

/** The folder cannot be walked: a listing that is not agent-tunnel's, or a provider too old to list it. */
export class NotAListing extends Error {
  constructor(url: string) {
    super(`not a folder listing: ${url}`)
  }
}

/** Files fetched at once: enough to fill the tunnel, few enough to keep memory even. */
const PARALLEL = 4

/**
 * Folders below the first that the walk goes into. A provider lists no
 * folder link that leads back to a folder above it, so this stops only a
 * walk that would not end: a provider that does list one.
 */
const MAX_DEPTH = 64

/** The folder is deeper than {@link MAX_DEPTH}: most likely a link that leads back into itself. */
export class TooDeep extends Error {
  constructor(path: string) {
    super(`the folders go too deep: ${path}`)
  }
}

const ROW =
  /<li><a href="([^"]*)"[^>]*><span class="i i-(folder|file)"><\/span><span class="name">[^<]*<\/span><span class="modified">([^<]*)<\/span>/g

/** `2026-12-21 21:00`, in UTC, as the listing writes it; `-` is not known. */
function parseModified(text: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(text)
  if (!match) return null
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number]
  return new Date(Date.UTC(year, month - 1, day, hour, minute))
}

/** The folders and files of a listing page, in its order; `null` if the page is not a listing. */
export function listingRows(html: string): ListingRow[] | null {
  if (!html.includes('<ul class="files">')) return null
  return [...html.matchAll(ROW)].map(([, href, kind, modified]) => ({
    href: href!,
    dir: kind === 'folder',
    modified: parseModified(modified!),
  }))
}

/** A file to fetch: its URL, and its path in the archive. */
type Wanted = { url: string; path: string; modified: Date | null }

/**
 * The archive of the folder at `folderUrl` (with its slash) and everything in
 * it. Hidden names are left out, as the listing leaves them out.
 */
export async function zipFolder(
  folderUrl: string,
  fetchSite: SiteFetch,
  progress: (now: ZipProgress) => void,
  signal: AbortSignal,
): Promise<Blob> {
  const now = new Date()
  const folders: ZipEntry[] = []
  const files: Wanted[] = []
  const pending: { url: string; prefix: string; depth: number }[] = [{ url: folderUrl, prefix: '', depth: 0 }]
  while (pending.length > 0) {
    const { url, prefix, depth } = pending.shift()!
    if (depth > MAX_DEPTH) throw new TooDeep(prefix)
    const listingUrl = new URL(url)
    listingUrl.search = LISTING_QUERY
    // `no-cache`, here and for each file: the folder as it is now, not a page the worker kept.
    const response = await fetchSite(listingUrl.href, { signal, cache: 'no-cache' })
    const rows = response.ok ? listingRows(await response.text()) : null
    if (!rows) throw new NotAListing(url)
    for (const row of rows) {
      const path = prefix + decodeURIComponent(row.href)
      const target = new URL(row.href, url).href
      if (row.dir) {
        folders.push({ path, bytes: new Uint8Array(), modified: row.modified ?? now })
        pending.push({ url: target, prefix: path, depth: depth + 1 })
      } else {
        files.push({ url: target, path, modified: row.modified })
      }
    }
  }

  const fetched: ZipEntry[] = new Array(files.length)
  let done = 0
  progress({ done, total: files.length })
  let next = 0
  // 1 file fails: the others stop, and none says how far it is after that.
  const all = new AbortController()
  const stop = () => all.abort(signal.reason)
  if (signal.aborted) stop()
  else signal.addEventListener('abort', stop, { once: true })
  const worker = async () => {
    while (next < files.length && !all.signal.aborted) {
      const index = next++
      const file = files[index]!
      const response = await fetchSite(file.url, { signal: all.signal, cache: 'no-cache' })
      if (!response.ok) throw new Error(`${file.path}: ${response.status}`)
      const bytes = await response.bytes()
      if (all.signal.aborted) return
      fetched[index] = { path: file.path, bytes, modified: file.modified ?? now }
      progress({ done: ++done, total: files.length })
    }
  }
  const workers = Array.from({ length: Math.min(PARALLEL, files.length) }, () =>
    worker().catch((error: unknown) => {
      // The first failure stops the rest; theirs, an abort, is not the cause.
      if (!all.signal.aborted) all.abort(error)
      throw error
    }),
  )
  // Every worker is done before the answer: none is left to fetch or to report.
  const ended = await Promise.allSettled(workers)
  signal.removeEventListener('abort', stop)
  if (all.signal.aborted) throw all.signal.reason
  const failed = ended.find((end) => end.status === 'rejected')
  if (failed) throw failed.reason
  return zip([...folders, ...fetched])
}

/** The archive's file name, from the folder's path in the share: its own name, or `shared-folder` at the root. */
export function zipName(folderPath: string): string {
  const name = decodeURIComponent(folderPath.split('/').filter(Boolean).at(-1) ?? '')
  return `${name === '' ? 'shared-folder' : name}.zip`
}
