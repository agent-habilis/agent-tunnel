#!/usr/bin/env bun
/**
 * Build the browser client: cargo to a .wasm, then wasm-bindgen to the JS
 * glue in `crates/agent-tunnel-wasm/dist/`.
 *
 * `--debug` builds the dev profile: faster to compile, larger to load.
 * `--if-stale` does nothing when `dist/` was built from the present sources.
 */
import path from 'node:path'
import zlib from 'node:zlib'

import { isStale, stamped, type Profile } from './wasm-inputs.ts'
import { ROOT, WASM_BINDGEN, WASM_TARGET, fail, run, wasmBindgenInstalled, wasmEnv } from './tools.ts'

const CRATE = path.join(ROOT, 'crates', 'agent-tunnel-wasm')
const release = !process.argv.includes('--debug')

// Release glue serves where debug glue does, and not the other way round.
const accepts: Profile[] | undefined = process.argv.includes('--if-stale')
  ? release
    ? ['release']
    : ['debug', 'release']
  : undefined
if (accepts && !isStale(ROOT, accepts)) process.exit(0)

if (!(await wasmBindgenInstalled())) {
  fail(['error: the pinned wasm-bindgen is not in .tools/', '       bun scripts/setup.ts'])
}

const env = wasmEnv()
// The build and all that it writes into `dist/`.
const built = await stamped(
  ROOT,
  async () => {
    run('cargo', ['build', '--target', WASM_TARGET, ...(release ? ['--release'] : [])], { cwd: CRATE, env })

    const artifact = path.join(CRATE, 'target', WASM_TARGET, release ? 'release' : 'debug', 'agent_tunnel_wasm.wasm')
    // `--target web`: ES modules that load the binary from a URL we pass in.
    run(WASM_BINDGEN, ['--target', 'web', '--out-dir', path.join(CRATE, 'dist'), artifact], { env })

    // The web server sends these as they are. Brotli at its best quality takes
    // seconds on the binary: here once, not at each server start.
    const binary = path.join(CRATE, 'dist', 'agent_tunnel_wasm_bg.wasm')
    const bytes = new Uint8Array(await Bun.file(binary).arrayBuffer())
    await Bun.write(
      `${binary}.br`,
      zlib.brotliCompressSync(bytes, {
        params: {
          [zlib.constants.BROTLI_PARAM_QUALITY]: zlib.constants.BROTLI_MAX_QUALITY,
          [zlib.constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
        },
      }),
    )
    await Bun.write(`${binary}.gz`, Bun.gzipSync(bytes, { level: 9 }))
  },
  release ? 'release' : 'debug',
  {
    accepts,
    // Cargo writes the lockfile here, not during the build.
    resolve: () => {
      const metadata = ['cargo', 'metadata', '--format-version', '1']
      if (Bun.spawnSync(metadata, { cwd: CRATE, env, stdout: 'ignore', stderr: 'inherit' }).exitCode !== 0) {
        fail(['error: cargo cannot resolve the dependencies of the browser client'])
      }
    },
  },
)

if (built) console.log(`built ${path.join(CRATE, 'dist')}`)
