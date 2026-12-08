#!/usr/bin/env bun
/**
 * Install the pinned dev tools into `.tools/`. Safe to run again: it skips a
 * tool that is already at its version.
 */
import { TOOLS, WASM_BINDGEN_VERSION, run, wasmBindgenInstalled } from './tools.ts'

if (await wasmBindgenInstalled()) {
  console.log(`wasm-bindgen ${WASM_BINDGEN_VERSION} is in .tools/`)
} else {
  run('cargo', ['install', 'wasm-bindgen-cli', '--version', WASM_BINDGEN_VERSION, '--locked', '--root', TOOLS])
}
