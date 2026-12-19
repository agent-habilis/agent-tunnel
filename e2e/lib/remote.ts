// Remote mode: with E2E_REMOTE=<ssh host>, every provider runs on that host (a native provider
// over ssh, a provider tab in its Chromium), and every viewer stays here. A host in another
// country makes each scenario cross a real distance.
//
// What crosses over ssh:
// - a shared folder: rsync to the host before the provider starts, and each edit after;
// - a local HTTP app: a reverse forward, so `port <n>` on the host reaches the app here;
// - the web app: a reverse forward, so a provider tab on the host loads it as `localhost`;
// - a provider tab's DevTools port: a forward, so it is driven from here.
//
// The traffic under test (relay, WebRTC) never goes over ssh.

import { basename, join } from "node:path";
import type { Subprocess } from "bun";

import type { Signal } from "./proc";
import { until } from "./wait";

/** The ssh host, or undefined for a local run. */
export const REMOTE = process.env.E2E_REMOTE || undefined;

/** The provider binary on the host. */
export const REMOTE_BINARY = process.env.E2E_REMOTE_BINARY ?? "~/Developer/agent-habilis/agent-tunnel/target/debug/agent-tunnel";

/** The Chromium on the host. */
export const REMOTE_CHROME = process.env.E2E_REMOTE_CHROME ?? "chromium";

/** Every file of a remote run lives under it, so cleanup is 1 `rm` and 1 `pkill`. */
export const REMOTE_ROOT = "/tmp/agent-tunnel-e2e-remote";

function host(): string {
  if (!REMOTE) throw new Error("not a remote run: set E2E_REMOTE");
  return REMOTE;
}

/** A command line for a remote shell, each argument quoted (a leading `~/` stays expandable). */
export function shellLine(args: string[]): string {
  return args
    .map((arg) => (arg.startsWith("~/") ? `~/${quote(arg.slice(2))}` : quote(arg)))
    .join(" ");
}

function quote(arg: string): string {
  return /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`;
}

/** Run `line` on the host, and return its stdout. Throws on a non-zero exit. */
export function ssh(line: string): string {
  const result = Bun.spawnSync(["ssh", "-o", "BatchMode=yes", host(), line], { stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`ssh ${host()} ${line}: ${result.stderr.toString().trim()}`);
  return result.stdout.toString();
}

/**
 * The argv of a long-lived remote process. It prints `PID <n>` first, then execs, so `<n>` is the
 * process itself: a SIGINT to the local ssh would not reach it, `kill -INT <n>` does. Its argv[0]
 * is `<REMOTE_ROOT>/<name>`, so `cleanupRemote` finds it whatever its arguments.
 */
export function remoteArgv(name: string, args: string[]): string[] {
  const [program, ...rest] = args;
  // RUST_LOG goes along, so `RUST_LOG=... E2E_REMOTE=...` traces a remote provider too.
  const log = process.env.RUST_LOG ? `export RUST_LOG=${quote(process.env.RUST_LOG)}; ` : "";
  const line = `${log}echo PID $$; exec -a ${quote(`${REMOTE_ROOT}/${name}`)} ${shellLine([program!])} ${shellLine(rest)}`;
  return ["ssh", "-o", "BatchMode=yes", host(), `bash -c ${quote(line)}`];
}

/** Send `signal` to a remote pid. Best-effort: the process may be gone. */
export function remoteKill(pid: string, signal: Signal) {
  try {
    ssh(`kill -${signal} ${pid} 2>/dev/null || true`);
  } catch {
    // The host is unreachable: teardown goes on, and `cleanupRemote` tries again.
  }
}

/** Whether the remote process is still alive. */
export function remoteAlive(pid: string): boolean {
  try {
    return ssh(`kill -0 ${pid} 2>/dev/null && echo yes || true`).trim() === "yes";
  } catch {
    return false;
  }
}

/** Mirror a local folder to `remoteDir` (created, and emptied of other files). */
export function pushFolder(localDir: string, remoteDir: string) {
  ssh(`mkdir -p ${quote(remoteDir)}`);
  const result = Bun.spawnSync(["rsync", "-a", "--delete", `${localDir}/`, `${host()}:${remoteDir}/`], { stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`rsync to ${host()}:${remoteDir}: ${result.stderr.toString().trim()}`);
}

/**
 * Write 1 file on the host, atomically: the content goes to a temp name, then a rename, as an
 * editor saves. A partial file would show the watcher a half-written page.
 */
export function pushFile(content: string, remotePath: string) {
  const temp = join(remotePath, "..", `.${basename(remotePath)}.tmp`);
  const result = Bun.spawnSync(
    ["ssh", "-o", "BatchMode=yes", host(), `cat > ${quote(temp)} && mv ${quote(temp)} ${quote(remotePath)}`],
    { stdin: new TextEncoder().encode(content), stderr: "pipe" },
  );
  if (result.exitCode !== 0) throw new Error(`write ${host()}:${remotePath}: ${result.stderr.toString().trim()}`);
}

/** Whether something on the host accepts TCP on `port`. */
export function remotePortOpen(port: number): boolean {
  try {
    return ssh(`(exec 3<>/dev/tcp/127.0.0.1/${port}) 2>/dev/null && echo open || true`).trim() === "open";
  } catch {
    return false;
  }
}

/** An ssh port forward, up for as long as the process lives. */
export class Forward {
  private constructor(private readonly proc: Subprocess) {}

  /**
   * `reverse`: the host's 127.0.0.1:`port` reaches this machine's. Otherwise this machine's
   * 127.0.0.1:`port` reaches the host's. Resolves once the forward carries a connection.
   */
  static async open(port: number, reverse: boolean, record: (message: string) => void): Promise<Forward> {
    const flag = reverse ? "-R" : "-L";
    const proc = Bun.spawn(
      ["ssh", "-N", "-o", "BatchMode=yes", "-o", "ExitOnForwardFailure=yes", flag, `127.0.0.1:${port}:127.0.0.1:${port}`, host()],
      { stdin: "ignore", stdout: "ignore", stderr: "ignore" },
    );
    record(`ssh ${flag} ${port} pid ${proc.pid}`);
    const forward = new Forward(proc);
    if (reverse) {
      await until(`the reverse forward of port ${port} on ${host()}`, () => {
        if (proc.exitCode !== null) throw new Error(`ssh -R ${port} exited: the port is taken on ${host()}?`);
        return remotePortOpen(port);
      });
    }
    return forward;
  }

  get exited(): Promise<number> {
    return this.proc.exited;
  }

  async close() {
    this.proc.kill();
    await this.proc.exited;
  }
}

/** Stop every remote process of a run, and delete its files. Returns what it stopped. */
export function cleanupRemote(): string {
  if (!REMOTE) return "";
  // `[/]tmp/...` matches the path but not itself: a plain pattern would match the command line
  // of the very shell that runs `pkill`, and kill it.
  const pattern = quote(`[/]${REMOTE_ROOT.slice(1)}`);
  try {
    // The plain path must stay out of this command line, so `rm` is a call of its own.
    const stopped = ssh(`pgrep -af ${pattern} || true; pkill -KILL -f ${pattern} || true`).trim();
    ssh(`rm -rf ${quote(REMOTE_ROOT)}`);
    return stopped;
  } catch (error) {
    return `cleanup on ${REMOTE} failed: ${error}`;
  }
}
