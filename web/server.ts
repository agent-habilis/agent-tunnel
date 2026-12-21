#!/usr/bin/env bun
/**
 * The web app server: the home page that shares a folder, the shell page
 * that views one, their scripts and styles, the service worker, the wasm,
 * and the sample site. It never sees a byte of a shared site: the service
 * worker answers those URLs over the tunnel.
 *
 * It builds the TS in memory at start. Use `bun --watch web/server.ts` to
 * rebuild on a change of the TS; rebuild the wasm with
 * `bun scripts/build-wasm.ts`.
 */
import path from 'node:path'
import zlib from 'node:zlib'

import { negotiate, type Coding } from './src/utils/encoding.ts'
import { DASHBOARD_PATH, frameUrlFor, HOME_PATH, legacyPath, SHARE_PREFIX, shellPath, shellRoute, siteRequest } from './src/utils/route.ts'

const PORT = Number(process.env.PORT ?? 3000)
const WEB = import.meta.dir
const WASM_DIST = path.join(WEB, '..', 'crates', 'agent-tunnel-wasm', 'dist')
const SAMPLE = path.join(WEB, '..', 'fixtures', 'site')

const NO_CACHE = { 'cache-control': 'no-cache' }
/**
 * The pages and their scripts and styles: the edge keeps them until the next
 * deploy purges it (s-maxage), and a browser asks the edge each time
 * (max-age=0), so a deploy shows at the next load. Redirects, 404s and the
 * frame's way back stay NO_CACHE: the edge never stores those.
 */
const EDGE = { 'cache-control': 'public, max-age=0, must-revalidate, s-maxage=31536000' }

async function bundle(entry: string): Promise<string> {
  const result = await Bun.build({
    entrypoints: [path.join(WEB, 'src', entry)],
    target: 'browser',
    minify: true,
  })
  if (!result.success) {
    for (const log of result.logs) console.error(log)
    process.exit(1)
  }
  const script = result.outputs.find((output) => output.kind === 'entry-point')
  return script!.text()
}

/** 1 app file in each coding, compressed once. */
type Bytes = Uint8Array<ArrayBuffer>
type Asset = { headers: Record<string, string>; identity: Bytes } & Record<Coding, Bytes>

function asset(body: string | Bytes, headers: Record<string, string>): Asset {
  const identity = typeof body === 'string' ? new TextEncoder().encode(body) : body
  return {
    headers,
    identity,
    br: new Uint8Array(
      zlib.brotliCompressSync(identity, {
        params: { [zlib.constants.BROTLI_PARAM_QUALITY]: zlib.constants.BROTLI_MAX_QUALITY },
      }),
    ),
    gzip: new Uint8Array(Bun.gzipSync(identity, { level: 9 })),
  }
}

function send(request: Request, { headers, ...bodies }: Asset): Response {
  const coding = negotiate(request.headers.get('accept-encoding'), ['br', 'gzip'])
  const vary = { ...headers, vary: 'accept-encoding' }
  if (!coding) return new Response(bodies.identity, { headers: vary })
  return new Response(bodies[coding], { headers: { ...vary, 'content-encoding': coding } })
}

async function wasm(): Promise<{ path: string; asset: Asset }> {
  const binary = path.join(WASM_DIST, 'agent_tunnel_wasm_bg.wasm')
  const files = [binary, `${binary}.br`, `${binary}.gz`].map((name) => Bun.file(name))
  if (!(await Promise.all(files.map((file) => file.exists()))).every(Boolean)) {
    console.error('error: no wasm build. Run: bun scripts/build-wasm.ts')
    process.exit(1)
  }
  const [identity, br, gzip] = await Promise.all(files.map(async (file) => new Uint8Array(await file.arrayBuffer())))
  // The name carries the content hash, so the browser can cache it forever
  // and a rebuild can never answer with a stale binary.
  const digest = new Bun.CryptoHasher('sha256').update(identity!).digest('hex').slice(0, 12)
  const headers = { 'content-type': 'application/wasm', 'cache-control': 'public, max-age=31536000, immutable' }
  return { path: `/wasm/agent_tunnel_wasm_bg.${digest}.wasm`, asset: { headers, identity: identity!, br: br!, gzip: gzip! } }
}

const [swJs, binary] = await Promise.all([bundle('sw.ts'), wasm()])
type Rendered = { slots: Record<string, string>; scripts: { home: string; shell: string }; chunks: Record<string, string> }

function isTexts(value: unknown): value is Record<string, string> {
  return typeof value === 'object' && value !== null && Object.values(value).every((text) => typeof text === 'string')
}

function isRendered(value: unknown): value is Rendered {
  if (typeof value !== 'object' || value === null || !('slots' in value) || !('scripts' in value) || !('chunks' in value)) return false
  const { slots, scripts, chunks } = value
  return isTexts(slots) && isTexts(scripts) && isTexts(chunks) && 'home' in scripts && 'shell' in scripts
}

/**
 * The HTML of the components and the script of each page, made once at start
 * (render-pages.tsx): the pages are painted before a script runs, and each
 * script hydrates only the page's client components. In a child process run
 * from web/: Bun reads the tsconfig of the directory it starts in, and web/'s
 * has the JSX and visage-dom of the components.
 */
async function rendered(): Promise<Rendered> {
  const child = Bun.spawn(['bun', path.join('src', 'render-pages.tsx')], { cwd: WEB, stdout: 'pipe', stderr: 'inherit' })
  const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
  if (code !== 0) {
    console.error('error: the pages did not render')
    process.exit(1)
  }
  const parsed: unknown = JSON.parse(out)
  if (!isRendered(parsed)) {
    console.error('error: the pages rendered to an unknown shape')
    process.exit(1)
  }
  return parsed
}
const { slots, scripts, chunks } = await rendered()
/**
 * A page with its slots filled; `app` fills APP, the app's HTML at the page's
 * path, and `preload` fills PRELOAD, the modulepreload links of its chunks.
 */
const page = async (name: string, app = '', preload = '') =>
  (await Bun.file(path.join(WEB, name)).text())
    .replace('{{WASM_PATH}}', binary.path)
    .replace('{{APP}}', app)
    .replace('{{PRELOAD}}', preload)
    .replace(/\{\{([A-Z]+)\}\}/g, (slot, name: string) => slots[name] ?? slot)
const text = (name: string) => Bun.file(path.join(WEB, name)).text()
// `dot`: a hidden file keeps its folder in the snapshot, as a pick does.
const sampleFiles = [...new Bun.Glob('**/*').scanSync({ cwd: SAMPLE, dot: true })].sort()
const isSampleFile = new Set(sampleFiles)

const SVG = { 'content-type': 'image/svg+xml', ...EDGE }
/** The icons of the home page (web/icons/, Lucide), at `/icons/<name>.svg`. */
const icons: Record<string, Asset> = Object.fromEntries(
  await Promise.all(
    [...new Bun.Glob('*.svg').scanSync({ cwd: path.join(WEB, 'icons') })].map(
      async (name) => [`/icons/${name}`, asset(await text(`icons/${name}`), SVG)] as const,
    ),
  ),
)
/**
 * home.css with each `url("/icons/<name>.svg")` inlined as a data URL. An
 * icon is a CSS mask, and a mask that has to be fetched again (the icons are
 * no-cache) draws nothing until the answer comes: a restyle, as a dialog or a
 * change of screen, made the icons blink. Inlined, they are in memory.
 */
async function homeCss(): Promise<string> {
  const css = await text('home.css')
  const names = [...new Set([...css.matchAll(/url\("\/icons\/([\w-]+\.svg)"\)/g)].map((match) => match[1]!))]
  const inlined = new Map(
    await Promise.all(
      names.map(async (name) => {
        const svg = (await text(`icons/${name}`)).replace(/<!--.*?-->/gs, '').replace(/\s+/g, ' ').trim()
        return [name, `url("data:image/svg+xml,${encodeURIComponent(svg)}")`] as const
      }),
    ),
  )
  return css.replace(/url\("\/icons\/([\w-]+\.svg)"\)/g, (_, name: string) => inlined.get(name)!)
}
const HTML = { 'content-type': 'text/html; charset=utf-8', ...EDGE }
const JS = { 'content-type': 'text/javascript; charset=utf-8', ...EDGE }
const CSS = { 'content-type': 'text/css; charset=utf-8', ...EDGE }

const APP: Record<string, Asset> = {
  // The 2 screens of 1 page, each rendered at its own path: the first paint is the right one, with no script.
  [HOME_PATH]: asset(await page('home.html', slots.APP_HOME, slots.PRELOAD_HOME), HTML),
  [DASHBOARD_PATH]: asset(await page('home.html', slots.APP_DASHBOARD, slots.PRELOAD_DASHBOARD), HTML),
  '/home.js': asset(scripts.home, JS),
  // The code that the scripts load later, such as the Share page's.
  ...Object.fromEntries(Object.entries(chunks).map(([name, code]) => [`/${name}`, asset(code, JS)])),
  '/home.css': asset(await homeCss(), CSS),
  '/visage.css': asset(await text('visage/system.css'), CSS),
  '/bar.css': asset(await text('bar.css'), CSS),
  '/info-tip.css': asset(await text('info-tip.css'), CSS),
  ...icons,
  // The brand badge of the site bar, as the tab's icon, on every page.
  '/favicon.svg': asset(await text('favicon.svg'), SVG),
  '/shell.js': asset(scripts.shell, JS),
  '/shell.css': asset(await text('shell.css'), CSS),
  // The worker lives at `/sw.js` and controls `/share/`.
  '/sw.js': asset(swJs, { ...JS, 'service-worker-allowed': SHARE_PREFIX }),
  [binary.path]: binary.asset,
}
const shellPage = asset(await page('shell.html'), HTML)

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

const server = Bun.serve({
  port: PORT,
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
    const app = APP[url.pathname]
    if (app) return send(request, app)
    switch (url.pathname) {
      case `${DASHBOARD_PATH}/`:
        return Response.redirect(DASHBOARD_PATH, 301)
      // The edge rewrites every shell path to this one, so 1 cached copy
      // answers them all: the page reads its hash from the address bar.
      case SHARE_PREFIX:
        return send(request, shellPage)
      case '/sample/manifest.json':
        return Response.json(sampleFiles, { headers: NO_CACHE })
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
    if (url.pathname.startsWith('/sample/')) {
      const name = decodeURIComponent(url.pathname.slice('/sample/'.length))
      if (isSampleFile.has(name)) return new Response(Bun.file(path.join(SAMPLE, name)), { headers: NO_CACHE })
    }
    // A frame URL reaches the server only when no worker controls the page,
    // for example after a hard reload. The shell of the same path is the way
    // back in.
    const site = siteRequest(url)
    if (site) return Response.redirect(shellPath(site.hash, site.path), 302)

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
