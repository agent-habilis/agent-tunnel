/**
 * Whether the wasm glue in `dist/` is what a build of the present sources
 * wrote. `build-wasm.ts` stamps each build with its profile and the hashes of
 * its inputs and outputs: an mtime would call the glue fresh after a checkout
 * of another commit.
 */
import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const WASM = 'crates/agent-tunnel-wasm'
const DIST = `${WASM}/dist`
const GLUE = `${DIST}/agent_tunnel_wasm.d.ts`
const STAMP = `${DIST}/inputs.sha256`
// Outside `dist/`, whose files are all outputs.
const LOCK = `${WASM}/target/stamp.lock`

export type Profile = 'debug' | 'release'

/** What the build reads outside the wasm crate, as globs from the repository root. */
const INPUTS = [
  'crates/agent-tunnel-proto/src/**/*',
  'crates/agent-tunnel-proto/Cargo.toml',
  // The wire crate inherits its dependencies from the root.
  'Cargo.toml',
  'rust-toolchain.toml',
  '.cargo/config.toml',
  'scripts/build-wasm.ts',
  'scripts/tools.ts',
  'scripts/wasm-inputs.ts',
]

const scan = (root: string, glob: string) => [...new Bun.Glob(glob).scanSync({ cwd: root, dot: true })]

/** Every file of the wasm crate that is not a product of the build. */
function crateFiles(root: string): string[] {
  return readdirSync(path.join(root, WASM), { withFileTypes: true })
    .filter((entry) => entry.name !== 'target' && entry.name !== 'dist')
    .flatMap((entry) => (entry.isDirectory() ? scan(root, `${WASM}/${entry.name}/**/*`) : [`${WASM}/${entry.name}`]))
}

function hashOf(root: string, files: string[]): string {
  const hash = new Bun.CryptoHasher('sha256')
  for (const file of files.sort()) {
    const bytes = readFileSync(path.join(root, file))
    hash.update(`${file}\0${bytes.length}\0`)
    hash.update(bytes)
  }
  return hash.digest('hex')
}

const inputsHash = (root: string) => hashOf(root, [...crateFiles(root), ...INPUTS.flatMap((glob) => scan(root, glob))])
const outputsHash = (root: string) =>
  hashOf(
    root,
    scan(root, `${DIST}/**/*`).filter((file) => file !== STAMP),
  )

type Stamp = { profile: Profile; inputs: string; outputs: string }

/** The stamp of `dist/`, if it has one and no output changed since. */
function intact(root: string): Stamp | undefined {
  try {
    return readStamp(root)
  } catch (error) {
    // Read with no lock: a build in another process can remove a file of dist/ meanwhile.
    if ((error as { code?: string }).code === 'ENOENT') return undefined
    throw error
  }
}

function readStamp(root: string): Stamp | undefined {
  if (!existsSync(path.join(root, GLUE)) || !existsSync(path.join(root, STAMP))) return undefined
  const [profile, inputs, outputs] = readFileSync(path.join(root, STAMP), 'utf8').split(' ')
  if ((profile !== 'debug' && profile !== 'release') || !inputs || outputs !== outputsHash(root)) return undefined
  return { profile, inputs, outputs }
}

export function isStale(root: string, accepts: Profile[] = ['release']): boolean {
  const stamp = intact(root)
  return !stamp || !accepts.includes(stamp.profile) || stamp.inputs !== inputsHash(root)
}

/** Whether `dist/` holds an intact release build. Needs no sources. */
export function isRelease(root: string): boolean {
  return intact(root)?.profile === 'release'
}

/** Record that `dist/` was built from the sources of this hash. */
export function stamp(root: string, profile: Profile = 'release', inputs = inputsHash(root)) {
  writeFileSync(path.join(root, STAMP), `${profile} ${inputs} ${outputsHash(root)}`)
}

/**
 * Run `work` while no other process writes `dist/`. The lock is that of an
 * SQLite file, which the system releases also when its holder dies.
 */
async function locked<T>(root: string, work: () => Promise<T>): Promise<T> {
  mkdirSync(path.dirname(path.join(root, LOCK)), { recursive: true })
  const lock = new Database(path.join(root, LOCK))
  try {
    try {
      // Not EXCLUSIVE: it takes 2 steps, so 2 builds that start together can both get BUSY.
      lock.run('BEGIN IMMEDIATE')
    } catch (error) {
      if ((error as { code?: string }).code !== 'SQLITE_BUSY') throw error
      console.log('waiting: another build of the wasm client runs')
      lock.run('PRAGMA busy_timeout = 1800000')
      lock.run('BEGIN IMMEDIATE')
    }
    return await work()
  } finally {
    lock.close()
  }
}

/**
 * Run `build`, and stamp what it built. The hash is that of the sources before
 * the build, so an edit during it leaves the glue stale. No stamp stays while
 * `dist/` is half new. It does not build if the glue of a profile in `accepts`
 * is fresh by the time it has the lock. Returns whether it built.
 */
export async function stamped(
  root: string,
  build: () => void | Promise<void>,
  profile: Profile = 'release',
  accepts?: Profile[],
): Promise<boolean> {
  return locked(root, async () => {
    if (accepts && !isStale(root, accepts)) return false
    rmSync(path.join(root, STAMP), { force: true })
    const inputs = inputsHash(root)
    await build()
    stamp(root, profile, inputs)
    return true
  })
}
