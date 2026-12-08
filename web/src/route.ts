/**
 * The URL layout:
 *
 * - `/app/<hash>/<path>`        the shell page: status bar + iframe. The
 *                               address bar shows the site path, so the URL is
 *                               the deep link to share, and a refresh lands on
 *                               the same page.
 * - `/app/_site/<hash>/<frame>/<path>`
 *                               the frame: the shared site itself. The service
 *                               worker answers these over the tunnel; they
 *                               never reach the server. `<frame>` names the
 *                               shell that holds the frame, so that a request
 *                               goes over that shell's tunnel even when 2 tabs
 *                               show the same hash.
 *
 * `_` is not Base58, so the frame prefix can never be a hash, and a shared
 * folder of any name is an ordinary deep link.
 */

const APP_PREFIX = '/app/'
const FRAME_PREFIX = '/app/_site/'
const SHELL_URL = new RegExp(`^${APP_PREFIX}([^/]+)(/.*)?$`)
const FRAME_URL = new RegExp(`^${FRAME_PREFIX}([^/]+)/([0-9a-f]+)(/.*)?$`)

/** A hash is Base58: letters and digits, no `0`, `O`, `I`, `l`. */
const HASH = /^[1-9A-HJ-NP-Za-km-z]+$/

export type ShellRoute = {
  hash: string
  /** The path below the site root, starting with `/`. */
  path: string
}

export type SiteRequest = {
  hash: string
  frame: string
  /** The path below the site root, starting with `/`. With the query, if the URL has one. */
  path: string
}

/** The hash and site path of a shell path, `/app/<hash>/<path>`, or `null`. */
export function shellRoute(pathname: string): ShellRoute | null {
  const match = SHELL_URL.exec(pathname)
  if (!match || !HASH.test(match[1]!)) return null
  return { hash: match[1]!, path: match[2] ?? '/' }
}

/** Is the window at `clientUrl` a shell page of `hash`? */
export function isShellOf(clientUrl: string, hash: string): boolean {
  return shellRoute(new URL(clientUrl).pathname)?.hash === hash
}

/** The tunnel request for a frame URL, or `null` if the URL is not one. */
export function siteRequest(url: URL): SiteRequest | null {
  const match = FRAME_URL.exec(url.pathname)
  if (!match || !HASH.test(match[1]!)) return null
  return { hash: match[1]!, frame: match[2]!, path: (match[3] ?? '/') + url.search }
}

/** A new id for the frame of 1 shell page. */
export function newFrameId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** `path` starts with `/`, and can carry a query and a fragment. */
export function shellPath(hash: string, path = '/'): string {
  return `${APP_PREFIX}${hash}${path}`
}

/** `path` starts with `/`, and can carry a query and a fragment. */
export function sitePath(hash: string, frame: string, path = '/'): string {
  return `${FRAME_PREFIX}${hash}/${frame}${path}`
}

/** The shell link that shows the frame at `frameUrl`, or `null` if it is not a frame URL. */
export function shellLinkFor(frameUrl: URL): string | null {
  const site = siteRequest(frameUrl)
  return site && shellPath(site.hash, site.path + frameUrl.hash)
}
