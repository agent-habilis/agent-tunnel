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

import { shellPath, shellRoute, siteRequest } from './src/route.ts'

const PORT = Number(process.env.PORT ?? 3000)
const WEB = import.meta.dir
const WASM_DIST = path.join(WEB, '..', 'crates', 'agent-tunnel-wasm', 'dist')
const SAMPLE = path.join(WEB, '..', 'fixtures', 'site')

const NO_CACHE = { 'cache-control': 'no-cache' }

async function bundle(entry: string): Promise<string> {
  const result = await Bun.build({ entrypoints: [path.join(WEB, 'src', entry)], target: 'browser', minify: true })
  if (!result.success) {
    for (const log of result.logs) console.error(log)
    process.exit(1)
  }
  const script = result.outputs.find((output) => output.kind === 'entry-point')
  return script!.text()
}

async function wasm(): Promise<{ path: string; bytes: Uint8Array }> {
  const file = Bun.file(path.join(WASM_DIST, 'agent_tunnel_wasm_bg.wasm'))
  if (!(await file.exists())) {
    console.error('error: no wasm build. Run: bun scripts/build-wasm.ts')
    process.exit(1)
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  // The name carries the content hash, so the browser can cache it forever
  // and a rebuild can never answer with a stale binary.
  const digest = new Bun.CryptoHasher('sha256').update(bytes).digest('hex').slice(0, 12)
  return { path: `/wasm/agent_tunnel_wasm_bg.${digest}.wasm`, bytes }
}

const [shellJs, homeJs, swJs, binary] = await Promise.all([
  bundle('shell.ts'),
  bundle('home.ts'),
  bundle('sw.ts'),
  wasm(),
])
const page = async (name: string) =>
  (await Bun.file(path.join(WEB, name)).text()).replace('{{WASM_PATH}}', binary.path)
const [shellHtml, homeHtml] = await Promise.all([page('shell.html'), page('home.html')])
// `dot`: a hidden file keeps its folder in the snapshot, as a pick does.
const sampleFiles = [...new Bun.Glob('**/*').scanSync({ cwd: SAMPLE, dot: true })].sort()
const isSampleFile = new Set(sampleFiles)

const HTML = { 'content-type': 'text/html; charset=utf-8', ...NO_CACHE }
const JS = { 'content-type': 'text/javascript; charset=utf-8', ...NO_CACHE }
const CSS = { 'content-type': 'text/css; charset=utf-8', ...NO_CACHE }

const server = Bun.serve({
  port: PORT,
  fetch(request) {
    const url = new URL(request.url)
    switch (url.pathname) {
      case '/':
      case '/app':
        return Response.redirect('/app/', 302)
      case '/app/':
        return new Response(homeHtml, { headers: HTML })
      case '/home.js':
        return new Response(homeJs, { headers: JS })
      case '/home.css':
        return new Response(Bun.file(path.join(WEB, 'home.css')), { headers: CSS })
      case '/shell.js':
        return new Response(shellJs, { headers: JS })
      case '/shell.css':
        return new Response(Bun.file(path.join(WEB, 'shell.css')), { headers: CSS })
      case '/sample/manifest.json':
        return Response.json(sampleFiles, { headers: NO_CACHE })
      case '/sw.js':
        // The worker lives at `/sw.js` and controls `/app/`.
        return new Response(swJs, { headers: { ...JS, 'service-worker-allowed': '/app/' } })
      case binary.path:
        return new Response(binary.bytes, {
          headers: { 'content-type': 'application/wasm', 'cache-control': 'public, max-age=31536000, immutable' },
        })
    }

    const shell = shellRoute(url.pathname)
    if (shell) {
      if (url.pathname === shellPath(shell.hash, '')) return Response.redirect(shellPath(shell.hash) + url.search, 301)
      // Any path below the hash is a deep link: the shell shows it in the frame.
      return new Response(shellHtml, { headers: HTML })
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
