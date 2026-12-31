// Build what a run tests from this checkout: the provider binary, and the wasm client that the
// web server sends. A run never uses an `agent-tunnel` on PATH.

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

import { isStale } from "../../scripts/wasm-inputs";

export const REPO_ROOT = resolve(import.meta.dir, "..", "..");

/**
 * Where cargo puts this repo's binaries. Asked from cargo itself, so CARGO_TARGET_DIR and
 * `build.target-dir` are honored and the suite never runs a stale binary from another dir.
 */
function targetDir(): string {
  const out = Bun.spawnSync(["cargo", "metadata", "--format-version", "1", "--no-deps"], {
    cwd: REPO_ROOT,
    stderr: "inherit",
  });
  if (out.exitCode !== 0) throw new Error("cargo metadata failed");
  return JSON.parse(out.stdout.toString()).target_directory as string;
}

export function binaryPath(): string {
  return join(targetDir(), "debug", "agent-tunnel");
}

async function run(what: string, cmd: string[]) {
  console.log(`build · ${what}`);
  const proc = Bun.spawn(cmd, { cwd: REPO_ROOT, stdout: "inherit", stderr: "inherit" });
  const code = await proc.exited;
  if (code !== 0) throw new Error(`${what} failed with exit code ${code}`);
}

export async function build(): Promise<string> {
  await run(`cargo build -p agent-tunnel (${REPO_ROOT})`, ["cargo", "build", "-p", "agent-tunnel"]);
  // A release build, only if `dist/` does not hold one of these sources.
  await run("the wasm client", ["bun", join(REPO_ROOT, "scripts", "build-wasm.ts"), "--if-stale"]);
  return requireBuilt();
}

export function requireBuilt(): string {
  const binary = binaryPath();
  if (!existsSync(binary)) throw new Error(`no binary at ${binary}; run without --no-build`);
  if (isStale(REPO_ROOT)) {
    throw new Error("no release wasm client of these sources; run without --no-build");
  }
  console.log(`binary · ${binary}`);
  return binary;
}
