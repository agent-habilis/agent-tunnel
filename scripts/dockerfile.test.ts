import { expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dir, '..')

/** The relative imports of `script` and of what they import, `script` included. */
function closure(script: string, seen = new Set<string>()): Set<string> {
  if (seen.has(script)) return seen
  seen.add(script)
  const loader = script.endsWith('.tsx') ? 'tsx' : 'ts'
  const source = readFileSync(path.join(ROOT, script), 'utf8')
  const imports = new Bun.Transpiler({ loader }).scanImports(source.replace(/^#!.*/, ''))
  for (const { path: specifier } of imports) {
    if (!specifier.startsWith('.')) continue
    const base = path.posix.join(path.posix.dirname(script), specifier)
    const file = [base, `${base}.ts`, `${base}.tsx`].find((one) => /\.tsx?$/.test(one) && existsSync(path.join(ROOT, one)))
    if (!file) throw new Error(`${script} imports ${specifier}, which is no script`)
    closure(file, seen)
  }
  return seen
}

/** The scripts that the stages run, and each file that one needs and no COPY line above it brings in. */
function scan(dockerfile: string): { scripts: string[]; missing: string[] } {
  const scripts: string[] = []
  const missing: string[] = []
  let copied: string[] = []
  for (const line of dockerfile.replace(/\\\n/g, ' ').split('\n')) {
    const words = line.trim().split(/\s+/)
    if (words[0] === 'FROM') copied = []
    if (words[0] === 'COPY') {
      const paths = words.slice(1).filter((word) => !word.startsWith('--'))
      const target = paths.pop()!
      // From another stage the source is a path there: the target says what arrives.
      const arrived = line.includes('--from=') ? [target] : paths
      copied.push(...arrived.map((one) => path.posix.normalize(one).replace(/\/$/, '')))
    }
    if (words[0] !== 'RUN') continue
    for (const [at, word] of words.entries()) {
      const script = words[at + 1]
      if (word !== 'bun' || !script || !/\.tsx?$/.test(script)) continue
      scripts.push(script)
      for (const file of closure(script)) {
        if (!copied.some((one) => one === '.' || file === one || file.startsWith(`${one}/`)))
          missing.push(`${script} needs ${file}`)
      }
    }
  }
  return { scripts, missing }
}

test('each script that the image runs has its imports in the image', () => {
  const { scripts, missing } = scan(readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8'))
  // Not 0 scripts, which would pass with no check.
  expect(scripts).toEqual(expect.arrayContaining(['scripts/setup.ts', 'scripts/build-wasm.ts', 'web/src/server/build.ts']))
  expect(missing).toEqual([])
})
