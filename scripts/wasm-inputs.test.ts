import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { isRelease, isStale, stamp, stamped } from './wasm-inputs.ts'

const work = mkdtempSync(path.join(tmpdir(), 'wasm-inputs-'))
afterAll(() => rmSync(work, { recursive: true, force: true }))

function write(root: string, file: string, text: string) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  writeFileSync(path.join(root, file), text)
}

/** A tree whose glue was just built. */
function built(): string {
  const root = mkdtempSync(path.join(work, 'repo-'))
  write(root, 'crates/agent-tunnel-wasm/src/lib.rs', 'fn a() {}')
  write(root, 'crates/agent-tunnel-proto/src/lib.rs', 'fn b() {}')
  write(root, 'crates/agent-tunnel-wasm/dist/agent_tunnel_wasm.d.ts', '')
  stamp(root)
  return root
}

test('glue built from these sources is fresh', () => {
  expect(isStale(built())).toBe(false)
})

for (const source of [
  'crates/agent-tunnel-wasm/src/lib.rs',
  'crates/agent-tunnel-wasm/src/new.rs',
  'crates/agent-tunnel-wasm/Cargo.lock',
  'crates/agent-tunnel-proto/src/lib.rs',
  'Cargo.toml',
  'rust-toolchain.toml',
  'scripts/build-wasm.ts',
]) {
  test(`an edit of ${source} makes the glue stale`, () => {
    const root = built()
    write(root, source, 'changed')
    expect(isStale(root)).toBe(true)
  })
}

const LIB = 'crates/agent-tunnel-wasm/src/lib.rs'

test('an edit while the build runs leaves the glue stale', async () => {
  const root = built()
  await stamped(root, () => write(root, LIB, 'fn edited() {}'))
  expect(isStale(root)).toBe(true)
})

test('a build that stops part way leaves no stamp', async () => {
  const root = built()
  write(root, LIB, 'fn next() {}')
  const build = stamped(root, () => {
    throw new Error('stopped part way')
  })
  await expect(build).rejects.toThrow('stopped part way')
  write(root, LIB, 'fn a() {}')
  expect(isStale(root)).toBe(true)
})

test('a build that fails after a wait leaves no stamp', async () => {
  const root = built()
  const build = stamped(root, async () => {
    await Bun.sleep(1)
    throw new Error('failed late')
  })
  await expect(build).rejects.toThrow('failed late')
  expect(isStale(root)).toBe(true)
})

const GLUE_JS = 'crates/agent-tunnel-wasm/dist/agent_tunnel_wasm.js'

test('debug glue is stale for a release, and fresh for the gate', async () => {
  const root = built()
  await stamped(root, () => {}, 'debug')
  expect(isStale(root, ['release'])).toBe(true)
  expect(isStale(root, ['debug', 'release'])).toBe(false)
})

test('an edit of an output makes the glue stale', async () => {
  const root = built()
  await stamped(root, () => write(root, GLUE_JS, 'built'))
  write(root, GLUE_JS, 'edited')
  expect(isStale(root)).toBe(true)
})

for (const source of ['crates/agent-tunnel-wasm/clippy.toml', 'scripts/wasm-inputs.ts']) {
  test(`an edit of ${source} makes the glue stale`, () => {
    const root = built()
    write(root, source, 'changed')
    expect(isStale(root)).toBe(true)
  })
}

test('a release accepts intact release glue only, with or without its sources', async () => {
  const root = built()
  rmSync(path.join(root, LIB))
  expect(isRelease(root)).toBe(true)
  write(root, GLUE_JS, 'edited')
  expect(isRelease(root)).toBe(false)
  await stamped(root, () => {}, 'debug')
  expect(isRelease(root)).toBe(false)
})

test('the build does not change the lockfile', () => {
  const script = readFileSync(path.join(import.meta.dir, 'build-wasm.ts'), 'utf8')
  expect(script).toMatch(/run\('cargo', \['build', '--locked'/)
})

test('a build waits for another one that writes the same dist/, and says so', async () => {
  const root = built()
  const log = path.join(root, 'log')
  const script = `
    import { appendFileSync } from 'node:fs'
    import { stamped } from ${JSON.stringify(path.join(import.meta.dir, 'wasm-inputs.ts'))}
    await stamped(${JSON.stringify(root)}, async () => {
      appendFileSync(${JSON.stringify(log)}, 'start ')
      await Bun.sleep(1000)
      appendFileSync(${JSON.stringify(log)}, 'end ')
    })`
  const builds = [0, 1].map(() => Bun.spawn([process.execPath, '-e', script], { stdout: 'pipe', stderr: 'inherit' }))
  const said = await Promise.all(builds.map((build) => new Response(build.stdout).text()))
  expect(await Promise.all(builds.map((build) => build.exited))).toEqual([0, 0])
  expect(readFileSync(log, 'utf8')).toBe('start end start end ')
  expect(said.sort()).toEqual(['', 'waiting: another build of the wasm client runs\n'])
})

test('glue that became fresh is not built again', async () => {
  const root = built()
  let builds = 0
  await stamped(root, () => void builds++, 'debug', ['debug', 'release'])
  expect(builds).toBe(0)
  expect(isRelease(root)).toBe(true)
})
