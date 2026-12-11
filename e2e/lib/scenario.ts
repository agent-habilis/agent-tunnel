// What a scenario file exports, and the context it runs in.

import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Server } from "bun";

import { REPO_ROOT } from "./build";
import { Chrome } from "./chrome";
import { Provider } from "./provider";
import { stamp } from "./wait";

export type Scenario = {
  name: string;
  /** One line: what it checks. */
  checks: string;
  timeoutMs?: number;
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
  private readonly browsers: Chrome[] = [];
  private readonly servers: Server<undefined>[] = [];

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

  /** A headless Chrome with a fresh profile under `<dir>/<name>/`. */
  async chrome(name: string): Promise<Chrome> {
    const chrome = await Chrome.launch(name, {
      runId: this.opts.runId,
      dir: join(this.dir, name),
      verbose: this.opts.verbose,
      record: (message) => this.record(message),
    });
    this.browsers.push(chrome);
    return chrome;
  }

  /** Stop this local server at teardown. */
  adopt(server: Server<undefined>) {
    this.servers.push(server);
    this.record(`local server on port ${server.port}`);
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
