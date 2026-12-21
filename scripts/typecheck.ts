#!/usr/bin/env bun
/**
 * Type check every TypeScript project of the repo with `bun check`: the
 * scripts (the root tsconfig.json), web/ and e2e/. One check per project, as
 * in visage: each has its own tsconfig.json, with its own JSX and libs.
 *
 *   bun scripts/typecheck.ts
 *
 * web/ imports the wasm glue: build it first (`bun scripts/build-wasm.ts`).
 */
import path from 'node:path'

import { ROOT } from './tools.ts'

const PROJECTS = ['.', 'web', 'e2e']

let failed = 0
for (const project of PROJECTS) {
  const started = Bun.nanoseconds()
  // `--no-script`: a project's own `typecheck` script must not run in its place.
  const check = Bun.spawn([process.execPath, 'check', '--no-script', '--no-pretty', '-p', path.join(ROOT, project)], {
    cwd: ROOT,
    stdout: 'inherit',
    stderr: 'inherit',
  })
  const code = await check.exited
  const ms = ((Bun.nanoseconds() - started) / 1e6).toFixed(0)
  const name = project === '.' ? 'scripts' : project
  console.log(`${code === 0 ? 'ok  ' : 'FAIL'} ${name.padEnd(8)} ${ms.padStart(5)}ms`)
  if (code !== 0) failed += 1
}

if (failed > 0) {
  console.error(`\n${failed} of ${PROJECTS.length} projects failed to type check`)
  process.exit(1)
}
