// agent-tunnel e2e runner: real providers, the real web app, and headless Chrome on this machine.
//
//   bun run.ts all                 every scenario
//   bun run.ts folder-renders port-root-absolute
//   bun run.ts folder              every scenario whose name starts with `folder`
//   bun run.ts list
//
// Flags: --no-build (reuse the built provider and wasm client), --keep (keep the run folder),
//        --verbose (stream every process's output and every browser's console live).
//
// A run: build → pre-clean → web server → scenarios → cleanup → leftover check.
//
// Logs: each scenario writes <run>/<scenario>/runner.log, a log per provider, and a console log
// per browser. When a scenario fails, those files and the error are copied to
// e2e/logs/<runId>/<scenario>/, which outlives the /tmp cleanup. The next run clears e2e/logs/.
// Exit code: 0 all passed, 1 a scenario failed, 2 an error or leftovers.
//
// Needs the internet: a browser meets a provider on a public iroh relay.

import { appendFileSync, existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { browserKind } from "./lib/browser";
import { build, requireBuilt } from "./lib/build";
import { knownFailures } from "./lib/known";
import { cleanup, leftovers, newRunId, preClean, runDir } from "./lib/sandbox";
import { Context, type Scenario } from "./lib/scenario";
import { cleanupRemote, Forward, REMOTE, REMOTE_BINARY, shellLine, ssh } from "./lib/remote";
import { startWeb, type Web } from "./lib/web";
import { stamp } from "./lib/wait";

async function loadScenarios(): Promise<Scenario[]> {
  const dir = join(import.meta.dir, "scenarios");
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".ts"))
    .sort();
  const scenarios: Scenario[] = [];
  for (const file of files) scenarios.push((await import(join(dir, file))).default as Scenario);
  return scenarios;
}

function parseArgs(argv: string[]) {
  const flags = new Set(argv.filter((arg) => arg.startsWith("--")));
  const names = argv.filter((arg) => !arg.startsWith("--"));
  return {
    names: names.length ? names : ["all"],
    build: !flags.has("--no-build"),
    keep: flags.has("--keep"),
    verbose: flags.has("--verbose"),
  };
}

/** By exact name, or by prefix: `folder` selects every `folder-*` scenario. */
function select(all: Scenario[], names: string[]): Scenario[] {
  if (names.includes("all")) return all;
  const picked = new Set<Scenario>();
  for (const name of names) {
    const hits = all.filter((s) => s.name === name || s.name.startsWith(`${name}-`));
    if (!hits.length) throw new Error(`no scenario named ${name}; try \`bun run.ts list\``);
    for (const hit of hits) picked.add(hit);
  }
  return all.filter((s) => picked.has(s));
}

async function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: Timer | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function main(): Promise<number> {
  const args = parseArgs(Bun.argv.slice(2));
  const all = await loadScenarios();
  if (args.names[0] === "list") {
    for (const s of all) console.log(`${s.name.padEnd(26)} ${s.checks}${s.chromeOnly ? " [Chrome only]" : ""}`);
    return 0;
  }
  const kind = browserKind();
  const picked = select(all, args.names);
  const scenarios = picked.filter((s) => kind === "chrome" || !s.chromeOnly);
  for (const s of picked.filter((s) => !scenarios.includes(s))) console.log(`skip ${s.name} · Chrome only: ${s.chromeOnly}`);

  const binary = args.build ? await build() : requireBuilt();
  preClean();
  const logsRoot = join(import.meta.dir, "logs");
  if (existsSync(logsRoot)) rmSync(logsRoot, { recursive: true, force: true });
  const runId = newRunId();
  const dir = runDir(runId);
  console.log(`run ${runId} · ${dir} · ${scenarios.length} scenario(s) · ${kind}`);
  if (REMOTE) {
    // Fail at once, not in the first scenario, when the host or its provider is missing.
    const version = ssh(shellLine([REMOTE_BINARY, "--version"])).trim();
    console.log(`remote · providers on ${REMOTE} (${version}), viewers here`);
    const stale = cleanupRemote();
    if (stale) console.log(`remote · stopped a previous run's processes:\n${stale}`);
  }

  let stopping = false;
  const onSignal = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`\n${signal}: cleaning up`);
    await cleanup(runId, args.keep);
    process.exit(2);
  };
  process.on("SIGINT", () => void onSignal("SIGINT"));
  process.on("SIGTERM", () => void onSignal("SIGTERM"));

  const results: { name: string; ok: boolean; ms: number }[] = [];
  let errored = false;
  let web: Web | null = null;
  try {
    const webLog = join(dir, "web.log");
    web = await startWeb({
      runId,
      logFile: webLog,
      verbose: args.verbose,
      record: (message) => appendFileSync(webLog, `${stamp()} ${message}\n`),
    });
    // A provider tab on the host loads the web app as `localhost`, as a viewer here does.
    const webForward = REMOTE ? await Forward.open(Number(new URL(web.url).port), true, () => {}) : null;
    const stopWeb = web.stop;
    web.stop = async () => {
      await webForward?.close();
      await stopWeb();
    };
    for (const scenario of scenarios) {
      const started = Date.now();
      console.log(`▶ ${scenario.name} — ${scenario.checks}`);
      const ctx = new Context(join(dir, scenario.name), { binary, runId, webUrl: web.url, verbose: args.verbose });
      let failure: string | null = null;
      try {
        await withTimeout(scenario.run(ctx), scenario.timeoutMs ?? 120_000, scenario.name);
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
        ctx.record(`FAILED: ${failure}`);
      } finally {
        await ctx.teardown();
      }
      const ms = Date.now() - started;
      results.push({ name: scenario.name, ok: !failure, ms });
      if (!failure) {
        console.log(`  ✓ ${scenario.name} (${ms}ms)`);
        continue;
      }
      console.log(`  ✗ ${scenario.name} (${ms}ms)\n    ${failure.replaceAll("\n", "\n    ")}`);
      // After teardown, so the logs hold each process's exit line.
      const dest = join(logsRoot, runId, scenario.name);
      ctx.saveDiagnostics(dest, failure);
      console.log(ctx.summary().replace(/^/gm, "    "));
      console.log(`    full logs: ${dest}`);
    }
  } catch (error) {
    errored = true;
    console.error(`error: ${error instanceof Error ? error.stack : error}`);
  } finally {
    await web?.stop();
    await cleanup(runId, args.keep);
  }
  const remoteLeft = REMOTE ? cleanupRemote() : "";

  const left = leftovers(runId, args.keep);
  const passed = results.filter((r) => r.ok).length;
  console.log(
    `\n${passed}/${results.length} passed${picked.length > scenarios.length ? `, ${picked.length - scenarios.length} skipped` : ""}`,
  );
  for (const r of results.filter((r) => !r.ok)) console.log(`  ✗ ${r.name}`);
  for (const line of knownFailures) console.log(line);
  if (remoteLeft) left.push(`on ${REMOTE}: ${remoteLeft.replaceAll("\n", "; ")}`);
  if (left.length) console.log(`leftovers: ${left.join("; ")}`);
  else console.log("cleanup · no leftovers");
  if (existsSync(join(logsRoot, runId))) console.log(`failure logs: ${join(logsRoot, runId)}`);

  if (errored || left.length) return 2;
  return passed === results.length ? 0 : 1;
}

process.exit(await main());
