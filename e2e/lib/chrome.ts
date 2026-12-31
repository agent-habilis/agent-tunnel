// A headless Chrome with its own profile, driven over the DevTools protocol with Bun's own
// WebSocket, so no test library is needed. Each scenario gets fresh browsers: no service
// worker, cache or storage carries over.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { Forward, REMOTE, REMOTE_CHROME, REMOTE_ROOT, remoteArgv, remoteKill } from "./remote";
import { markedEnv } from "./sandbox";
import { freePort, stamp, until } from "./wait";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/**
 * On a CI runner (Ubuntu 23.10 and later), AppArmor blocks the user namespaces of Chrome's
 * sandbox, and Chrome does not start. The runner is a throwaway VM: run without the sandbox there.
 */
const SANDBOX_FLAGS = process.env.CI ? ["--no-sandbox"] : [];

/**
 * Some seconds after its start, Chrome downloads models for its own features, up to 33 MB each. A
 * tab that has a download folder gets them there, as `downloads.html`: a scenario that looks at
 * what a page saved then finds files that no page saved. Without this feature it asks for none.
 */
const NO_MODELS = "--disable-features=OptimizationHints";

export type ChromeOptions = {
  runId: string;
  /** The profile goes in `<dir>/profile`, the console log in `<dir>/console.log`. */
  dir: string;
  verbose?: boolean;
  record: (message: string) => void;
};

export class Chrome {
  private constructor(
    readonly name: string,
    /** Stops the browser, and resolves once it is gone. */
    private readonly stop: () => Promise<void>,
    private readonly port: string,
    private readonly opts: ChromeOptions,
  ) {}

  /**
   * A headless Chromium on the remote host (lib/remote.ts), driven from here through a forward
   * of its DevTools port. The port is the same number on both ends, so the WebSocket URLs that
   * DevTools hands out work here as they are.
   */
  static async launchRemote(name: string, opts: ChromeOptions): Promise<Chrome> {
    mkdirSync(opts.dir, { recursive: true });
    const port = freePort();
    const profile = `${REMOTE_ROOT}${opts.dir}/profile`;
    let pid: string | undefined;
    const proc = Bun.spawn(
      remoteArgv(`chrome-${name}`, [
        REMOTE_CHROME,
        "--headless=new",
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${profile}`,
        "--no-first-run",
        NO_MODELS,
        "about:blank",
      ]),
      { stdin: "ignore", stdout: "pipe", stderr: "ignore" },
    );
    void (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of proc.stdout) pid ??= /PID (\d+)/.exec(decoder.decode(chunk))?.[1];
    })();
    opts.record(`spawn chrome ${name} on ${REMOTE}, DevTools port ${port}`);
    const forward = await Forward.open(port, false, opts.record);
    await until(
      `${name} DevTools on ${REMOTE}`,
      () => {
        if (proc.exitCode !== null) throw new Error(`chrome ${name} on ${REMOTE} exited`);
        return fetch(`http://127.0.0.1:${port}/json/version`).then(
          (r) => r.ok,
          () => false,
        );
      },
      60_000,
    );
    opts.record(`chrome ${name} runs on ${REMOTE} as pid ${pid}`);
    const stop = async () => {
      if (pid) remoteKill(pid, "KILL");
      await forward.close();
      proc.kill();
      await proc.exited;
    };
    return new Chrome(name, stop, String(port), opts);
  }

  static async launch(name: string, opts: ChromeOptions): Promise<Chrome> {
    if (!existsSync(CHROME)) throw new Error(`no Chrome at ${CHROME}; set CHROME`);
    const profile = join(opts.dir, "profile");
    mkdirSync(profile, { recursive: true });
    const proc = Bun.spawn(
      [
        CHROME,
        "--headless=new",
        "--remote-debugging-port=0",
        `--user-data-dir=${profile}`,
        "--no-first-run",
        NO_MODELS,
        ...SANDBOX_FLAGS,
        "about:blank",
      ],
      { env: markedEnv(opts.runId), stdout: "ignore", stderr: "ignore" },
    );
    opts.record(`spawn chrome ${name} pid ${proc.pid}`);
    const port = await until(`${name} DevTools port`, () => {
      const file = join(profile, "DevToolsActivePort");
      return existsSync(file) && readFileSync(file, "utf8").split("\n")[0];
    });
    const stop = async () => {
      proc.kill();
      await proc.exited;
    };
    return new Chrome(name, stop, port, opts);
  }

  /** The first tab. */
  async page(): Promise<Page> {
    const targets: Target[] = await (await fetch(`http://127.0.0.1:${this.port}/json/list`)).json();
    const first = targets.find((target) => target.type === "page");
    if (!first) throw new Error(`${this.name} has no tab`);
    return Page.connect(first.webSocketDebuggerUrl, this.consoleLine);
  }

  /** A new tab on `url`. */
  async newPage(url = "about:blank"): Promise<Page> {
    const target: Target = await (
      await fetch(`http://127.0.0.1:${this.port}/json/new?${encodeURIComponent(url)}`, { method: "PUT" })
    ).json();
    return Page.connect(target.webSocketDebuggerUrl, this.consoleLine);
  }

  /**
   * The tab whose URL ends with `suffix`, once there is one: a tab that a page opened by itself,
   * such as a plain text file, which the viewer opens in a tab of its own.
   */
  async openedPage(suffix: string): Promise<Page> {
    const target: Target = await until(`a tab on …${suffix}`, async () => {
      const targets: Target[] = await (await fetch(`http://127.0.0.1:${this.port}/json/list`)).json();
      return targets.find((each) => each.type === "page" && each.url.endsWith(suffix));
    });
    return Page.connect(target.webSocketDebuggerUrl, this.consoleLine);
  }

  private readonly consoleLine = (line: string) => {
    appendFileSync(join(this.opts.dir, "console.log"), `${stamp()} [${this.name}] ${line}\n`);
    if (this.opts.verbose) console.log(`      [${this.name}] ${line}`);
  };

  close() {
    return this.stop();
  }
}

/** A tab or a worker, as Chrome lists them at `/json/list`. */
type Target = { type: string; url: string; webSocketDebuggerUrl: string };

/** A value of the page, as the DevTools protocol sends it. */
type RemoteObject = { value?: unknown; description?: string };

type ExceptionDetails = { text: string; exception?: { description?: string } };

/** 1 message from the browser: the reply to a command (`id`), or an event (`method`). */
type Message = {
  id?: number;
  method?: string;
  error?: { message: string };
  result?: unknown;
  params?: { type?: string; args?: RemoteObject[]; exceptionDetails?: ExceptionDetails; suggestedFilename?: string };
};

/** The reply to `Runtime.evaluate`. */
type Evaluated = { result: RemoteObject; exceptionDetails?: ExceptionDetails };

/**
 * How long a command may take to be answered. One that a dead or replaced page was sent never is,
 * and a scenario that waits for it only learns at its own limit, with no word of what it waited for.
 */
const REPLY_MS = 60_000;

/** `reply`, or an error that names `what` once it has not come in `REPLY_MS`. */
function answered<T>(reply: Promise<T>, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const limit = setTimeout(() => reject(new Error(`no reply in ${REPLY_MS}ms: ${what}`)), REPLY_MS);
    // A command that is not waited for must not keep the run alive.
    limit.unref();
    void reply.then(resolve, reject).finally(() => clearTimeout(limit));
  });
}

/** 1 tab: `send` a command and wait for its result. Console output goes to the browser's log. */
export class Page {
  private nextId = 1;
  private readonly pending = new Map<number, (message: Message) => void>();
  private onLoad: (() => void) | null = null;
  private onCrash: (() => void) | null = null;
  /**
   * The name of each file this tab began to save, in order. A download folder does not tell 2 saves
   * from 1: Chrome writes the second file of a name over the first.
   */
  readonly downloads: string[] = [];

  private constructor(private readonly socket: WebSocket) {}

  static async connect(wsUrl: string, log: (line: string) => void): Promise<Page> {
    const socket = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = reject;
    });
    const page = new Page(socket);
    socket.onmessage = (event) => {
      const message: Message = JSON.parse(String(event.data));
      if (message.method === "Page.loadEventFired") page.onLoad?.();
      if (message.method === "Inspector.targetCrashed") page.onCrash?.();
      if (message.method === "Page.downloadWillBegin") page.downloads.push(message.params?.suggestedFilename ?? "");
      if (message.method === "Runtime.consoleAPICalled") {
        const text = (message.params?.args ?? []).map((arg) => arg.value ?? arg.description ?? "").join(" ");
        log(`console.${message.params?.type} | ${text}`);
      }
      if (message.method === "Runtime.exceptionThrown") {
        const details = message.params?.exceptionDetails;
        log(`exception | ${details?.exception?.description ?? details?.text}`);
      }
      if (message.id === undefined) return;
      page.pending.get(message.id)?.(message);
      page.pending.delete(message.id);
    };
    await page.send("Runtime.enable");
    await page.send("Page.enable");
    return page;
  }

  send(method: string, params: object = {}): Promise<unknown> {
    const reply = new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, (message) => (message.error ? reject(new Error(message.error.message)) : resolve(message.result)));
      this.socket.send(JSON.stringify({ id, method, params }));
    });
    return answered(reply, `${method} ${JSON.stringify(params).slice(0, 160)}`);
  }

  /** Evaluate `expression` in the page, await a promise it returns, and return its value. */
  async evaluate<T>(expression: string): Promise<T> {
    const result = (await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })) as Evaluated;
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    }
    return result.result.value as T;
  }

  /** Go to `url` without waiting for its load: a shell's load says little about the frame. */
  goto(url: string) {
    return this.send("Page.navigate", { url });
  }

  /** Run `command` and wait for the load event of the page it starts. */
  private async load(command: string, params: object = {}) {
    const loaded = new Promise<void>((resolve) => (this.onLoad = resolve));
    await this.send(command, params);
    await answered(loaded, `the load after ${command}`);
    this.onLoad = null;
  }

  /**
   * Kill the tab's process, and resolve once it is gone. A command sent before that may be lost
   * with it, and is then never answered: the crash itself never is.
   */
  async crash() {
    const gone = new Promise<void>((resolve) => (this.onCrash = resolve));
    await this.send("Inspector.enable");
    // Never answered, so not waited for.
    this.socket.send(JSON.stringify({ id: this.nextId++, method: "Page.crash" }));
    await answered(gone, "the crash of the tab");
    this.onCrash = null;
  }

  navigate(url: string) {
    return this.load("Page.navigate", { url });
  }

  reload() {
    return this.load("Page.reload");
  }

  /** Chrome does not play media in a background tab. */
  front() {
    return this.send("Page.bringToFront");
  }

  /** Close the tab, not only this connection to it. */
  async close() {
    await this.send("Page.close").catch(() => {});
    this.socket.close();
  }
}
