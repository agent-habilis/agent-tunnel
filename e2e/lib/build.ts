// Build what a run tests from this checkout: the provider binary, and the wasm client that the
// web server sends. A run never uses an `agent-tunnel` on PATH.

import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

export const REPO_ROOT = resolve(import.meta.dir, "..", "..");
const WASM_CRATE = join(REPO_ROOT, "crates", "agent-tunnel-wasm");
const WASM_BINARY = join(WASM_CRATE, "dist", "agent_tunnel_wasm_bg.wasm");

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

/** The newest mtime of the files under `dir`, `target/` and `dist/` left out. */
function newest(dir: string): number {
  let latest = 0;
  for (const name of readdirSync(dir)) {
    if (name === "target" || name === "dist" || name.startsWith(".")) continue;
    const path = join(dir, name);
    const stat = statSync(path);
    latest = Math.max(latest, stat.isDirectory() ? newest(path) : stat.mtimeMs);
  }
  return latest;
}

/** The wasm build takes a minute: only when its sources are newer than its output. */
function wasmStale(): boolean {
  if (!existsSync(WASM_BINARY)) return true;
  const sources = Math.max(newest(WASM_CRATE), newest(join(REPO_ROOT, "crates", "agent-tunnel-proto")));
  return sources > statSync(WASM_BINARY).mtimeMs;
}

export async function build(): Promise<string> {
  await run(`cargo build -p agent-tunnel (${REPO_ROOT})`, ["cargo", "build", "-p", "agent-tunnel"]);
  if (wasmStale()) await run("the wasm client", ["bun", join(REPO_ROOT, "scripts", "build-wasm.ts")]);
  else console.log("build · the wasm client is up to date");
  return requireBuilt();
}

export function requireBuilt(): string {
  const binary = binaryPath();
  if (!existsSync(binary)) throw new Error(`no binary at ${binary}; run without --no-build`);
  if (!existsSync(WASM_BINARY)) throw new Error(`no wasm client at ${WASM_BINARY}; run without --no-build`);
  console.log(`binary · ${binary}`);
  return binary;
}
