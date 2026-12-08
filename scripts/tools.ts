/**
 * The dev tools of this repo, pinned, installed into `.tools/`. Nothing here
 * reads a tool from the global PATH.
 */
import { existsSync } from 'node:fs'
import path from 'node:path'

export const ROOT = path.resolve(import.meta.dir, '..')
export const TOOLS = path.join(ROOT, '.tools')

/** Must equal the `wasm-bindgen` version that the wasm crate pins. */
export const WASM_BINDGEN_VERSION = '0.2.126'
export const WASM_BINDGEN = path.join(TOOLS, 'bin', 'wasm-bindgen')

export const WASM_TARGET = 'wasm32-unknown-unknown'

/** Run a command with inherited output. Exit with its code if it fails. */
export function run(cmd: string, args: string[], options: { cwd?: string; env?: Record<string, string | undefined> } = {}): void {
  const proc = Bun.spawnSync([cmd, ...args], {
    cwd: options.cwd ?? ROOT,
    env: options.env ?? process.env,
    stdout: 'inherit',
    stderr: 'inherit',
  })
  if (proc.exitCode !== 0) process.exit(proc.exitCode ?? 1)
}

export function fail(lines: string[]): never {
  for (const line of lines) console.error(line)
  process.exit(1)
}

export async function wasmBindgenInstalled(): Promise<boolean> {
  if (!existsSync(WASM_BINDGEN)) return false
  const proc = Bun.spawnSync([WASM_BINDGEN, '--version'])
  return proc.stdout.toString().trim() === `wasm-bindgen ${WASM_BINDGEN_VERSION}`
}

/**
 * The environment for a wasm32 build. `ring` (through iroh's QUIC stack) has
 * C code, and Apple clang cannot emit wasm. Homebrew LLVM can. The clang of a
 * Linux system can too, so a miss is fatal only on macOS.
 */
export function wasmEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env }
  for (const prefix of ['/opt/homebrew/opt/llvm/bin', '/usr/local/opt/llvm/bin']) {
    if (existsSync(`${prefix}/clang`)) {
      env.CC = `${prefix}/clang`
      env.CC_wasm32_unknown_unknown = `${prefix}/clang`
      env.AR = `${prefix}/llvm-ar`
      return env
    }
  }
  if (process.platform === 'darwin') {
    fail(['error: Apple clang cannot compile for wasm, and no Homebrew LLVM was found', '       brew install llvm'])
  }
  return env
}
