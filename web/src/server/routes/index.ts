/**
 * The routes of the web server, over the files it sends (assets.ts): from
 * dev.ts, which builds them at start, or from main.ts, the compiled
 * binary, which carries them built.
 */
import { NO_CACHE, SAMPLE_PREFIX, type Asset, type Assets } from '../assets/index.ts'
import { negotiate } from '../../client/utils/encoding/index.ts'
import {
  APP_PATH,
  DASHBOARD_PATH,
  NOT_FOUND,
  DOCS_PATH,
  frameUrlFor,
  legacyPath,
  SHARE_PREFIX,
  shellPath,
  shellRoute,
  siteRequest,
} from '../../client/utils/route/index.ts'

const CODINGS = ['br', 'gzip'] as const

/** `asset` in the coding the client weighs highest, of those it has. */
function send(request: Request, asset: Asset): Response {
  const offer = CODINGS.filter((coding) => asset[coding])
  const coding = negotiate(request.headers.get('accept-encoding'), offer)
  const headers = offer.length > 0 ? { ...asset.headers, vary: 'accept-encoding' } : asset.headers
  if (!coding) return new Response(asset.identity, { headers })
  return new Response(asset[coding], { headers: { ...headers, 'content-encoding': coding } })
}

/**
 * `url` with the scheme of `referer` when the 2 have the same host. The edge
 * ends TLS, so this server sees `http://agent-tunnel.net/about` for a page
 * whose referrer is `https://agent-tunnel.net/...`: the same site, which a
 * check of the origin would take for another.
 */
function asSeenBy(url: URL, referer: string | null): URL {
  let source: URL
  try {
    source = new URL(referer ?? '')
  } catch {
    return url
  }
  if (source.host !== url.host || source.protocol === url.protocol) return url
  const seen = new URL(url)
  seen.protocol = source.protocol
  return seen
}

/** Serve `assets` on `port`, until SIGTERM or SIGINT. */
export function startServer(assets: Assets, port: number): void {
  const shellPage = assets[SHARE_PREFIX]!
  const server = Bun.serve({
    port,
    fetch(request) {
      const url = new URL(request.url)
      // A link of the shared site to a root-absolute URL, `/about`, navigates
      // its frame out of the frame prefix, and the worker does not see a URL
      // out of its scope. The referrer names the frame: back below it. 307
      // keeps the method and body of a form post.
      if (request.headers.get('sec-fetch-dest') === 'iframe') {
        const referer = request.headers.get('referer')
        const target = frameUrlFor(asSeenBy(url, referer), referer)
        if (target) return new Response(null, { status: 307, headers: { location: target, ...NO_CACHE } })
      }
      // The pages, scripts and styles, the wasm, the sample's file list, and
      // the shell page at SHARE_PREFIX (the edge rewrites every shell path to
      // it, so 1 cached copy answers them all).
      const asset = assets[url.pathname]
      if (asset) return send(request, asset)
      if (url.pathname.startsWith(`${DOCS_PATH}/`) && assets[url.pathname.slice(0, -1)] && url.pathname.endsWith('/')) {
        return new Response(null, { status: 302, headers: { location: url.pathname.slice(0, -1) + url.search, ...NO_CACHE } })
      }
      // The address of the app before. Not kept, as a 301 would be.
      if (url.pathname === DASHBOARD_PATH || url.pathname === `${DASHBOARD_PATH}/`) {
        return new Response(null, { status: 302, headers: { location: APP_PATH + url.search, ...NO_CACHE } })
      }

      // The first layout, under `/app/`: its links are in the output of
      // released binaries.
      const legacy = legacyPath(url.pathname)
      if (legacy) return Response.redirect(legacy + url.search, 301)

      const shell = shellRoute(url.pathname)
      if (shell) {
        if (url.pathname === shellPath(shell.hash, '')) return Response.redirect(shellPath(shell.hash) + url.search, 301)
        // Any path below the hash is a deep link: the shell shows it in the frame.
        return send(request, shellPage)
      }
      if (url.pathname.startsWith(SAMPLE_PREFIX)) {
        const file = assets[decodeURIComponent(url.pathname)]
        if (file) return send(request, file)
      }
      // A frame URL reaches the server only when no worker controls the page,
      // for example after a hard reload. The shell of the same path is the way
      // back in.
      const site = siteRequest(url)
      if (site) return Response.redirect(shellPath(site.hash, site.path), 302)

      // A page for a person; for a script or a program, the word.
      const notFound = assets[NOT_FOUND]
      if (notFound && request.headers.get('accept')?.includes('text/html')) {
        const page = send(request, notFound)
        return new Response(page.body, { status: 404, headers: { ...Object.fromEntries(page.headers), ...NO_CACHE } })
      }
      return new Response('not found', { status: 404 })
    },
  })

  console.log(`agent-tunnel web on ${server.url}`)

  // As process 1 of a container, a signal with no handler is ignored: without
  // these, `docker stop` waits its 10 s and then kills the server.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      server.stop()
      process.exit(0)
    })
  }
}
