/**
 * The URL layout:
 *
 * - `/`                          the landing page.
 * - `/docs`, `/docs/<name>`      the docs, from src/docs.
 * - `/app`                       the app: share from this tab, or join a
 *                                share. While this tab shares, it is the
 *                                sharer dashboard. A move between it and the
 *                                landing page is no load: the tab is the
 *                                server. `/dashboard` was its address.
 * - `/share/<hash>/<path>`       the shell page: status bar + iframe. The
 *                                address bar shows the site path, so the URL is
 *                                the deep link to share, and a refresh lands on
 *                                the same page. Every one is the same document:
 *                                the edge serves 1 cached copy for all of them.
 * - `/share/_site/<hash>/<frame>/<path>`
 *                                the frame: the shared site itself. The service
 *                                worker answers these over the tunnel; they
 *                                never reach the server. `<frame>` names the
 *                                shell that holds the frame, so that a request
 *                                goes over that shell's tunnel even when 2 tabs
 *                                show the same hash.
 *
 * A hash never starts with `_`, so the frame prefix can never be a hash, and a shared
 * folder of any name is an ordinary deep link.
 *
 * The first layout had all of these under `/app/`: {@link legacyPath} maps
 * its links, which released binaries print, to this one.
 */

/** The address of the landing page. */
export const HOME_PATH = '/'
/** The place among the assets of the page for an address that the site does not have: no address, as it has no `/`. */
export const NOT_FOUND = '404'

/** The address of the app: its start, and the dashboard of a share. */
export const APP_PATH = '/app'

/** The address of the docs, with a page at each name below it. */
export const DOCS_PATH = '/docs'

/** The address of the app before. */
export const DASHBOARD_PATH = '/dashboard'

/** The scope of the service worker: the shells and their frames. */
export const SHARE_PREFIX = '/share/'
const FRAME_PREFIX = '/share/_site/'
const SHELL_URL = new RegExp(`^${SHARE_PREFIX}([^/]+)(/.*)?$`)
const FRAME_URL = new RegExp(`^${FRAME_PREFIX}([^/]+)/([0-9a-f]+)(/.*)?$`)

/** A hash is base64url. The version byte of the ticket makes its first character a letter, never `-` or `_`. */
const HASH = /^[A-Za-z][\w-]*$/

/** The shortest ticket, with no relay: 39 bytes in base64url (crates/agent-tunnel-proto/src/ticket.rs). */
const HASH_MIN = 52

/** How a ticket of `agent-tunnel pipe` starts (pipe_ticket.rs). */
const PIPE_PREFIX = 'pipe_'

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

/** The hash and site path of a shell path, `/share/<hash>/<path>`, or `null`. */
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
  return `${SHARE_PREFIX}${hash}${path}`
}

/** `path` starts with `/`, and can carry a query and a fragment. */
export function sitePath(hash: string, frame: string, path = '/'): string {
  return `${FRAME_PREFIX}${hash}/${frame}${path}`
}

/**
 * The path that the page at `pathname` has as its root: the frame, for a page
 * of a shared site, else none. The web app is such a page when its own server
 * is shared.
 */
export function pageBase(pathname: string): string {
  const match = FRAME_URL.exec(pathname)
  return match ? sitePath(match[1]!, match[2]!, '') : ''
}

/** The shell link that shows the frame at `frameUrl`, or `null` if it is not a frame URL. */
export function shellLinkFor(frameUrl: URL): string | null {
  const site = siteRequest(frameUrl)
  return site && shellPath(site.hash, site.path + frameUrl.hash)
}

/**
 * The shell path of the share that `url`, an address in a page of a share, is a
 * link of, or `null` if it is none. The page can have it as it is, `/share/<hash>/`,
 * or below its own frame. Only an address of `origin` with the hash of a real
 * ticket: a shared site can have a `/share/photos/` of its own.
 */
export function otherShare(url: URL, origin: string): string | null {
  if (url.origin !== origin) return null
  const own = siteRequest(url)
  return shareAt(own ? below(own, url) : url)
}

/** The link of the innermost share that `url` names: by its shell path, or by its frame. */
function shareAt(url: URL): string | null {
  const site = siteRequest(url)
  if (site) return shareAt(below(site, url)) ?? linkOf(site.hash, site.path + url.hash)
  const shell = shellRoute(url.pathname)
  return shell && linkOf(shell.hash, shell.path + url.search + url.hash)
}

/** The address that the site of a frame has for `url`. */
function below(site: SiteRequest, url: URL): URL {
  return new URL(url.origin + site.path + url.hash)
}

/** Whether `hash` can be the ticket of a share: `photos` can not. */
export function isTicket(hash: string): boolean {
  return hash.length >= HASH_MIN && !hash.startsWith(PIPE_PREFIX)
}

function linkOf(hash: string, path: string): string | null {
  return isTicket(hash) ? shellPath(hash, path) : null
}

/**
 * A root-absolute URL in the shared site, `/api/x`, would leave the frame
 * prefix and reach the web app. These map it back below the frame.
 */

/** The location of a site response, with a root-absolute one moved below the frame. */
export function siteLocation(location: string, { hash, frame }: Pick<SiteRequest, 'hash' | 'frame'>): string {
  return location.startsWith('/') && !location.startsWith('//') ? sitePath(hash, frame, location) : location
}

/**
 * The frame URL for a request that the shared site made to a root-absolute
 * URL, or `null` if `url` is a frame URL already or `from` is not a frame.
 * `from` is the URL of the page or worker that made the request.
 */
export function frameUrlFor(url: URL, from: string | null | undefined): string | null {
  if (!from || siteRequest(url)) return null
  let source: URL
  try {
    source = new URL(from)
  } catch {
    return null
  }
  if (source.origin !== url.origin) return null
  const site = siteRequest(source)
  return site && new URL(sitePath(site.hash, site.frame, url.pathname + url.search), url).href
}

/**
 * The address in this layout of an address of the first one, under `/app/`,
 * or `null` if `pathname` is not one: `/app/` is the app, and so is
 * `/app/share/` (the sharer dashboard of then), and `/app/<rest>` is
 * `/share/<rest>`. `/app` itself is of this layout.
 */
export function legacyPath(pathname: string): string | null {
  if (pathname === '/app/' || pathname === '/app/share' || pathname === '/app/share/') return APP_PATH
  return pathname.startsWith('/app/') ? `${SHARE_PREFIX}${pathname.slice('/app/'.length)}` : null
}

/** The URL in `text`, which can lack its scheme or its host, or `null`. */
function urlIn(text: string): URL | null {
  try {
    if (text.startsWith('/')) return new URL(text, 'https://x')
    return new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    return null
  }
}

/**
 * Where a person who has `text` goes: the shell path of a share link, of any
 * host and of either layout, or of a hash alone. Always a path, so it opens on
 * this site, never on the host in the text.
 */
export function joinTarget(text: string): { path: string } | { error: 'empty' | 'pipe' | 'unknown' } {
  const given = text.trim()
  if (given === '') return { error: 'empty' }
  const url = urlIn(HASH.test(given) ? shellPath(given) : given)
  if (!url) return { error: 'unknown' }
  url.pathname = legacyPath(url.pathname) ?? url.pathname
  const frame = siteRequest(url)
  const shell = shellRoute(url.pathname)
  const route = frame ?? (shell && { hash: shell.hash, path: shell.path + url.search })
  if (route?.hash.startsWith(PIPE_PREFIX)) return { error: 'pipe' }
  if (!route || route.hash.length < HASH_MIN) return { error: 'unknown' }
  // Built from the hash and the path, never cut from the text: it cannot name a host.
  return { path: shellPath(route.hash, route.path + url.hash) }
}

/** The last name of a path, decoded; as written where a `%` of it is no escape. */
export function fileName(path: string): string {
  const name = path.split('?', 1)[0]!.split('/').at(-1) ?? ''
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}
