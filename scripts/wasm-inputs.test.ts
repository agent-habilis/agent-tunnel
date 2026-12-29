import { afterAll, expect, spyOn, test } from 'bun:test'
import * as fs from 'node:fs'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

test('a file of dist/ that goes away during the read makes the glue stale', async () => {
  const root = built()
  await stamped(root, () => write(root, GLUE_JS, ''))
  expect(isStale(root)).toBe(false)
  const read = fs.readFileSync
  const failWith = (code: string) =>
    spyOn(fs, 'readFileSync').mockImplementation(((file: string, encoding?: 'utf8') => {
      if (file.endsWith(GLUE_JS)) throw Object.assign(new Error(code), { code })
      return read(file, encoding as 'utf8')
    }) as typeof fs.readFileSync)
  const gone = failWith('ENOENT')
  try {
    expect(isStale(root)).toBe(true)
    expect(isRelease(root)).toBe(false)
  } finally {
    gone.mockRestore()
  }
  const denied = failWith('EACCES')
  try {
    expect(() => isStale(root)).toThrow('EACCES')
  } finally {
    denied.mockRestore()
  }
})

test('the build does not change the lockfile', () => {
  const script = readFileSync(path.join(import.meta.dir, 'build-wasm.ts'), 'utf8')
  expect(script).toMatch(/run\('cargo', \['build', '--locked'/)
})

const WAITING = 'waiting: another build of the wasm client runs\n'

/** A process that builds the glue of `root`; its build is `work`, the body of an async function. */
function builder(root: string, work: string) {
  const script = `
    import { appendFileSync, existsSync } from 'node:fs'
    import { stamped } from ${JSON.stringify(path.join(import.meta.dir, 'wasm-inputs.ts'))}
    await stamped(${JSON.stringify(root)}, async () => { ${work} })`
  return Bun.spawn([process.execPath, '-e', script], { stdout: 'pipe', stderr: 'inherit' })
}

test('a build waits for another one that writes the same dist/, and says so', async () => {
  const root = built()
  const log = path.join(root, 'log')
  const release = path.join(root, 'release')
  const note = (word: string) => `appendFileSync(${JSON.stringify(log)}, '${word} ')`
  const work = `
    ${note('start')}
    while (!existsSync(${JSON.stringify(release)})) await Bun.sleep(10)
    ${note('end')}`
  const builds = [builder(root, work)]
  try {
    while (!existsSync(log)) await Bun.sleep(10)
    builds.push(builder(root, work))
    const [first, second] = builds
    const said = second!.stdout.getReader()
    expect(new TextDecoder().decode((await said.read()).value)).toBe(WAITING)
    writeFileSync(release, '')
    expect(await Promise.all(builds.map((build) => build.exited))).toEqual([0, 0])
    expect(await new Response(first!.stdout).text()).toBe('')
    expect(readFileSync(log, 'utf8')).toBe('start end start end ')
  } finally {
    for (const build of builds) build.kill()
  }
}, 30_000)

test('of 2 builds that start together, at most 1 says that it waits', async () => {
  for (let round = 0; round < 8; round++) {
    const root = built()
    const builds = [0, 1].map(() => builder(root, 'await Bun.sleep(100)'))
    const said = await Promise.all(builds.map((build) => new Response(build.stdout).text()))
    expect(await Promise.all(builds.map((build) => build.exited))).toEqual([0, 0])
    expect(said.join('')).not.toBe(WAITING + WAITING)
  }
}, 30_000)

test('glue that became fresh is not built again', async () => {
  const root = built()
  let builds = 0
  await stamped(root, () => void builds++, 'debug', ['debug', 'release'])
  expect(builds).toBe(0)
  expect(isRelease(root)).toBe(true)
})
