#!/usr/bin/env bun
/**
 * The web app server, from the sources: the landing page, the docs, the app
 * that shares a folder, the shell page that views one, their scripts and
 * styles, the service worker, the wasm, and the sample site. It never sees a
 * byte of a shared site: the service worker answers those URLs over the tunnel.
 *
 * It builds its files in memory at start (build.ts). Use
 * `bun --watch web/src/server/dev.ts` to rebuild on a change of the TS; rebuild the
 * wasm with `bun scripts/build-wasm.ts`. The image runs main.ts instead,
 * compiled, with the files built ahead of time.
 */
import { buildAssets } from './build.ts'
import { startServer } from './routes/index.ts'

let assets
try {
  assets = await buildAssets()
} catch (error) {
  console.error(`error: ${(error as Error).message}`)
  process.exit(1)
}
startServer(assets, Number(process.env['PORT'] ?? 3000))
