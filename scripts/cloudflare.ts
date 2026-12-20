#!/usr/bin/env bun
/**
 * The Cloudflare zone of the web app, from web/cloudflare/zone.ts, through
 * the `cf` CLI:
 *
 * - `bun scripts/cloudflare.ts plan`: which phases differ. It only reads.
 * - `bun scripts/cloudflare.ts apply`: validate, then replace each phase that
 *   differs. Only the phases that zone.ts lists are touched.
 * - `bun scripts/cloudflare.ts purge`: empty the edge cache. A deploy runs it
 *   once the new container serves: before, the edge would keep the old build.
 *
 * Exit codes: 0 nothing differs (or done), 1 a phase differs (plan), 2 an error.
 */
import { differs, PHASES, ZONE, type Rule } from '../web/cloudflare/zone.ts'

type Result = { ok: boolean; stdout: string; stderr: string }

async function cf(args: string[]): Promise<Result> {
  const proc = Bun.spawn(['cf', ...args, '--zone', ZONE, '-q'], { stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
  return { ok: (await proc.exited) === 0, stdout, stderr }
}

function die(message: string): never {
  console.error(message)
  process.exit(2)
}

/** The live rules of a phase; none for a phase that has no entrypoint yet. */
async function live(phase: string): Promise<Partial<Rule>[]> {
  const res = await cf(['rulesets', 'entrypoint', 'get', phase])
  if (!res.ok) {
    if (/\[10003\]/.test(res.stderr)) return []
    die(`could not read ${phase}:\n${res.stderr}`)
  }
  const ruleset = JSON.parse(res.stdout) as { rules?: Partial<Rule>[]; result?: { rules?: Partial<Rule>[] } }
  return ruleset.rules ?? ruleset.result?.rules ?? []
}

async function plan(): Promise<string[]> {
  const changed: string[] = []
  for (const [phase, rules] of Object.entries(PHASES)) {
    const current = await live(phase)
    const same = !differs(rules, current)
    console.log(`${same ? '=' : '~'} ${phase}: ${rules.length} rule(s) here, ${current.length} live`)
    if (!same) changed.push(phase)
  }
  return changed
}

const command = process.argv[2]
if (command === 'plan') {
  process.exit((await plan()).length > 0 ? 1 : 0)
} else if (command === 'apply') {
  const changed = await plan()
  for (const phase of changed) {
    const body = JSON.stringify({ rules: PHASES[phase] })
    const check = await cf(['rulesets', 'entrypoint', 'replace', phase, '--body', body, '--validate-only'])
    if (!check.ok) die(`${phase} does not validate:\n${check.stderr}`)
    const write = await cf(['rulesets', 'entrypoint', 'replace', phase, '--body', body])
    if (!write.ok) die(`could not replace ${phase}:\n${write.stderr}`)
    console.log(`replaced ${phase}`)
  }
  if (changed.length === 0) console.log('nothing to apply')
} else if (command === 'purge') {
  const res = await cf(['cache', 'purge', '--body', JSON.stringify({ purge_everything: true }), '--force'])
  if (!res.ok) die(`could not purge:\n${res.stderr}`)
  console.log(`purged the edge cache of ${ZONE}`)
} else {
  die('usage: bun scripts/cloudflare.ts plan | apply | purge')
}
