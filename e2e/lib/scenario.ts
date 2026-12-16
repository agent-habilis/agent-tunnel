// What a scenario file exports, and the context it runs in.

import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Server } from "bun";

import { REPO_ROOT } from "./build";
import { type Browser, browserKind } from "./browser";
import { Chrome } from "./chrome";
import { Provider } from "./provider";
import { Safari } from "./safari";
import { Forward, pushFile, pushFolder, REMOTE, REMOTE_ROOT } from "./remote";
import { stamp } from "./wait";

export type Scenario = {
  name: string;
  /** One line: what it checks. */
  checks: string;
  timeoutMs?: number;
  /** Why only Chrome can run this, such as a DevTools command. A Safari run skips it. */
  chromeOnly?: string;
  run(ctx: Context): Promise<void>;
};

export type RunOptions = {
  binary: string;
  runId: string;
  /** The web app that opens the links. */
  webUrl: string;
  verbose?: boolean;
};

/** The shared sample site. */
export const SAMPLE_SITE = join(REPO_ROOT, "fixtures", "site");

export class Context {
  /** Every step and process lifecycle line, timestamped: `<dir>/runner.log`. */
  readonly runnerLog: string;
  private readonly started = Date.now();
  private readonly providers: Provider[] = [];
  private readonly browsers: Browser[] = [];
  private readonly servers: Server<undefined>[] = [];
  private readonly forwards: Forward[] = [];
  /** In a remote run: each local folder that a provider shares → its copy on the host. */
  private readonly remoteDirs = new Map<string, string>();

  constructor(
    readonly dir: string,
    readonly opts: RunOptions,
  ) {
    mkdirSync(dir, { recursive: true });
    this.runnerLog = join(dir, "runner.log");
  }

  get webUrl(): string {
    return this.opts.webUrl;
  }

  /** The home page, where a tab shares a folder. */
  get homeUrl(): string {
    return `${this.opts.webUrl}/app/`;
  }

  /** `agent-tunnel <args...>`, with this run's web app. Resolves once it prints its link. */
  async provider(name: string, args: string[]): Promise<Provider> {
    if (REMOTE && args[0] === "folder" && args[1]) args = ["folder", this.remoteFolder(args[1]), ...args.slice(2)];
    const provider = await Provider.start(name, this.opts.binary, args, this.opts.webUrl, {
      runId: this.opts.runId,
      logFile: join(this.dir, `${name}.log`),
      verbose: this.opts.verbose,
      record: (message) => this.record(message),
    });
    this.providers.push(provider);
    this.log(`${name} shares ${provider.link}`);
    return provider;
  }

  /**
   * A copy of a local folder on the remote host, for a provider there. Its edits go through
   * `write`.
   */
  private remoteFolder(local: string): string {
    const remote = `${REMOTE_ROOT}${this.dir}/${local.split("/").pop()}`;
    pushFolder(local, remote);
    this.remoteDirs.set(local, remote);
    this.record(`pushed ${local} to ${REMOTE}:${remote}`);
    return remote;
  }

  /** Write a file of a shared folder: here, and on the host in a remote run. */
  write(dir: string, file: string, content: string) {
    writeFileSync(join(dir, file), content);
    const remote = this.remoteDirs.get(dir);
    if (remote) pushFile(content, `${remote}/${file}`);
  }

  /**
   * A headless Chrome with a fresh profile under `<dir>/<name>/`. In a remote run, the browser
   * named `provider` (a provider tab) runs on the host.
   */
  async chrome(name: string): Promise<Chrome> {
    const launch = REMOTE && name === "provider" ? Chrome.launchRemote : Chrome.launch;
    const chrome = await launch(name, {
      runId: this.opts.runId,
      dir: join(this.dir, name),
      verbose: this.opts.verbose,
      record: (message) => this.record(message),
    });
    this.browsers.push(chrome);
    return chrome;
  }

  /**
   * A browser of the kind under test (`E2E_BROWSER`), for a viewer or a provider tab. A scenario
   * that needs a Chrome whatever the kind asks `chrome`.
   */
  async browser(name: string): Promise<Browser> {
    const kind = browserKind();
    if (kind === "chrome") return this.chrome(name);
    if (REMOTE) throw new Error(`E2E_BROWSER=${kind} does not run with E2E_REMOTE`);
    mkdirSync(join(this.dir, name), { recursive: true });
    const safari = await Safari.launch(kind, name, {
      runId: this.opts.runId,
      dir: join(this.dir, name),
      verbose: this.opts.verbose,
      record: (message) => this.record(message),
    });
    this.browsers.push(safari);
    return safari;
  }

  /**
   * Stop this local server at teardown. In a remote run, the host's port of the same number
   * reaches it, so `port <n>` works for a provider there.
   */
  async adopt(server: Server<undefined>) {
    this.servers.push(server);
    this.record(`local server on port ${server.port}`);
    if (REMOTE) this.forwards.push(await Forward.open(server.port!, true, (message) => this.record(message)));
  }

  /** An empty folder under the scenario dir, with these files. */
  folder(name: string, files: Record<string, string> = {}): string {
    const dir = join(this.dir, name);
    mkdirSync(dir, { recursive: true });
    for (const [file, content] of Object.entries(files)) writeFileSync(join(dir, file), content);
    return dir;
  }

  /** A scenario step: printed to the console and recorded in the runner log. */
  log(message: string) {
    console.log(`    · ${this.elapsed()} ${message}`);
    this.record(message);
  }

  /** Recorded in the runner log only. */
  record(message: string) {
    appendFileSync(this.runnerLog, `${stamp()} +${this.elapsed()} ${message}\n`);
  }

  private elapsed(): string {
    return `${((Date.now() - this.started) / 1000).toFixed(1)}s`;
  }

  /** Stop every provider, browser and local server that is still up. */
  async teardown() {
    for (const server of this.servers) server.stop(true);
    await Promise.all([...this.providers.map((p) => p.stop()), ...this.browsers.map((b) => b.close().catch(() => {}))]);
    await Promise.all(this.forwards.map((f) => f.close()));
  }

  /** After a failure: copy every log (not the Chrome profiles) to `dest`, which outlives /tmp. */
  saveDiagnostics(dest: string, error: string) {
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(dest, "error.txt"), error + "\n");
    for (const file of this.logFiles()) cpSync(join(this.dir, file), join(dest, file.replaceAll("/", "-")));
  }

  /** A short console summary of a failure: the tail of each log. */
  summary(lines = 15): string {
    const out: string[] = [];
    for (const file of this.logFiles()) out.push(`${file} (last ${lines}):`, ...tail(join(this.dir, file), lines));
    return out.join("\n");
  }

  /** `runner.log`, each provider's log, and each browser's `console.log`, relative to the dir. */
  private logFiles(): string[] {
    const files = readdirSync(this.dir).filter((name) => name.endsWith(".log"));
    for (const chrome of this.browsers) {
      const file = join(chrome.name, "console.log");
      if (existsSync(join(this.dir, file))) files.push(file);
    }
    return files.sort((a, b) => (a === "runner.log" ? -1 : b === "runner.log" ? 1 : a.localeCompare(b)));
  }
}

/** Periodic lines that crowd out the useful tail; they stay in the full logs. */
const NOISE = /browsers? on WebRTC|ICE candidates/;

function tail(path: string, lines: number): string[] {
  if (!existsSync(path)) return ["  (none)"];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line && !NOISE.test(line))
    .slice(-lines)
    .map((line) => `  ${line}`);
}
