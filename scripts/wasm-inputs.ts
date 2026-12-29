/**
 * Whether the wasm glue in `dist/` is older than its sources. `build-wasm.ts`
 * stamps each build with the hash of its inputs: an mtime would call the glue
 * fresh after a checkout of another commit.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const WASM = 'crates/agent-tunnel-wasm'
const GLUE = `${WASM}/dist/agent_tunnel_wasm.d.ts`
const STAMP = `${WASM}/dist/inputs.sha256`

/** Every file that the build reads, as globs from the repository root. */
const INPUTS = [
  `${WASM}/src/**/*`,
  `${WASM}/Cargo.toml`,
  `${WASM}/Cargo.lock`,
  'crates/agent-tunnel-proto/src/**/*',
  'crates/agent-tunnel-proto/Cargo.toml',
  // The wire crate inherits its dependencies from the root.
  'Cargo.toml',
  'rust-toolchain.toml',
  '.cargo/config.toml',
  'scripts/build-wasm.ts',
  'scripts/tools.ts',
]

function inputsHash(root: string): string {
  const files = INPUTS.flatMap((glob) => [...new Bun.Glob(glob).scanSync({ cwd: root, dot: true })]).sort()
  const hash = new Bun.CryptoHasher('sha256')
  for (const file of files) {
    const bytes = readFileSync(path.join(root, file))
    hash.update(`${file}\0${bytes.length}\0`)
    hash.update(bytes)
  }
  return hash.digest('hex')
}

export function isStale(root: string): boolean {
  if (!existsSync(path.join(root, GLUE)) || !existsSync(path.join(root, STAMP))) return true
  return readFileSync(path.join(root, STAMP), 'utf8') !== inputsHash(root)
}

/** Record that `dist/` was built from the sources of this hash. */
export function stamp(root: string, hash = inputsHash(root)) {
  writeFileSync(path.join(root, STAMP), hash)
}

/**
 * Run `build`, and stamp what it built. The hash is that of the sources before
 * the build, so an edit during it leaves the glue stale. No stamp stays while
 * `dist/` is half new.
 */
export async function stamped(root: string, build: () => void | Promise<void>) {
  rmSync(path.join(root, STAMP), { force: true })
  const hash = inputsHash(root)
  await build()
  stamp(root, hash)
}
