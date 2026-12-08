#!/usr/bin/env bun
/**
 * Build the browser client: cargo to a .wasm, then wasm-bindgen to the JS
 * glue in `crates/agent-tunnel-wasm/dist/`.
 *
 * `--debug` builds the dev profile: faster to compile, larger to load.
 */
import path from 'node:path'

import { ROOT, WASM_BINDGEN, WASM_TARGET, fail, run, wasmBindgenInstalled, wasmEnv } from './tools.ts'

const CRATE = path.join(ROOT, 'crates', 'agent-tunnel-wasm')
const release = !process.argv.includes('--debug')

if (!(await wasmBindgenInstalled())) {
  fail(['error: the pinned wasm-bindgen is not in .tools/', '       bun scripts/setup.ts'])
}

const env = wasmEnv()
run('cargo', ['build', '--target', WASM_TARGET, ...(release ? ['--release'] : [])], { cwd: CRATE, env })

const artifact = path.join(CRATE, 'target', WASM_TARGET, release ? 'release' : 'debug', 'agent_tunnel_wasm.wasm')
// `--target web`: ES modules that load the binary from a URL we pass in.
run(WASM_BINDGEN, ['--target', 'web', '--out-dir', path.join(CRATE, 'dist'), artifact], { env })

console.log(`built ${path.join(CRATE, 'dist')}`)
