// Safari, driven over W3C WebDriver by its own `safaridriver`. Safari has no DevTools protocol, no
// headless mode and no way to crash a tab, so this is not Chrome with another name: it needs a
// screen, and its automation windows open on it. One session for each browser, and 1 window for
// each page.
//
// Safari Technology Preview has its own driver and its own "Allow Remote Automation" setting
// (`safaridriver --enable`, once, under sudo). This file changes no setting: a refused session
// fails with the text that Safari gave.

import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";

import type { Browser, BrowserKind, BrowserOptions, Page } from "./browser";
import { markedEnv } from "./sandbox";
import { freePort, stamp, until } from "./wait";

const DRIVERS = {
  safari: "/usr/bin/safaridriver",
  "safari-tp": "/Applications/Safari Technology Preview.app/Contents/MacOS/safaridriver",
} as const;

/** The key that WebDriver gives an element reference. */

/** Hook the console of the page, once, and hand over what it has seen. Chrome sends these as events. */
const WRAP = (expression: string) => `
  const done = arguments[arguments.length - 1];
  const seen = (window.__e2eConsole ??= (() => {
    const lines = [];
    for (const type of ['log', 'info', 'warn', 'error']) {
      const original = console[type].bind(console);
      console[type] = (...args) => {
        lines.push('console.' + type + ' | ' + args.map((arg) => { try { return typeof arg === 'string' ? arg : JSON.stringify(arg); } catch { return String(arg); } }).join(' '));
        original(...args);
      };
    }
    // Safari has no DevTools: log what the page's own peer connections gather, to see why one does not connect.
    const Original = window.RTCPeerConnection;
    if (Original) {
      window.RTCPeerConnection = class extends Original {
        constructor(...args) {
          super(...args);
          const note = (text) => lines.push('console.log | [e2e ice] ' + text);
          this.addEventListener('icecandidate', (event) => note('local ' + (event.candidate ? event.candidate.candidate : 'gathering ends')));
          this.addEventListener('iceconnectionstatechange', () => note('ice ' + this.iceConnectionState));
          this.addEventListener('connectionstatechange', () => note('connection ' + this.connectionState));
        }
      };
    }
    window.addEventListener('error', (event) => lines.push('exception | ' + event.message));
    window.addEventListener('unhandledrejection', (event) => lines.push('exception | ' + String(event.reason)));
    return lines;
  })());
  const take = () => seen.splice(0);
  Promise.resolve()
    .then(() => (0, eval)(${JSON.stringify(expression)}))
    .then(
      (value) => done({ ok: true, value: value === undefined ? null : value, console: take() }),
      (error) => done({ ok: false, error: String((error && error.stack) || error), console: take() }),
    );
`;

export class Safari implements Browser {
  /** Commands run 1 at a time: each one acts on the window that is current. */
  private chain: Promise<unknown> = Promise.resolve();
  private current: string | null = null;

  private constructor(
    readonly kind: BrowserKind,
    readonly name: string,
    private readonly base: string,
    private readonly session: string,
    private readonly stopDriver: () => Promise<void>,
    private readonly opts: BrowserOptions,
  ) {}

  static async launch(kind: "safari" | "safari-tp", name: string, opts: BrowserOptions): Promise<Safari> {
    const driver = process.env.SAFARIDRIVER ?? DRIVERS[kind];
    if (!existsSync(driver)) throw new Error(`no safaridriver at ${driver}; set SAFARIDRIVER`);
    const port = freePort();
    const proc = Bun.spawn([driver, "-p", String(port)], { env: markedEnv(opts.runId), stdout: "ignore", stderr: "ignore" });
    opts.record(`spawn ${kind} driver ${name} pid ${proc.pid} on port ${port}`);
    const stopDriver = async () => {
      proc.kill();
      await proc.exited;
    };
    const base = `http://127.0.0.1:${port}`;
    try {
      await until(
        `the ${kind} driver answers`,
        () =>
          fetch(`${base}/status`).then(
            (r) => r.ok,
            () => false,
          ),
        20_000,
      );
      const answer = await request<{ sessionId: string; capabilities?: { browserName?: string; browserVersion?: string } }>(
        base,
        "POST",
        "/session",
        {
          capabilities: { alwaysMatch: { timeouts: { script: 120_000, pageLoad: 60_000 } } },
        },
      );
      const session = answer.sessionId;
      opts.record(`${kind} session ${session}: ${answer.capabilities?.browserName} ${answer.capabilities?.browserVersion}`);
      return new Safari(kind, name, base, session, stopDriver, opts);
    } catch (error) {
      await stopDriver();
      throw new Error(
        `${(error as Error).message}\nIf Safari refused the session: Remote Automation is off for this Safari. Run \`sudo ${driver} --enable\` once.`,
        { cause: error },
      );
    }
  }

  /** Run `command` with `handle` as the current window. */
  exclusive<T>(handle: string, command: () => Promise<T>): Promise<T> {
    const run = this.chain.then(async () => {
      if (this.current !== handle) {
        await this.call("POST", "/window", { handle });
        this.current = handle;
      }
      return command();
    });
    this.chain = run.catch(() => {});
    return run;
  }

  call<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
    return request<T>(this.base, method, `/session/${this.session}${path}`, body);
  }

  forget(handle: string) {
    if (this.current === handle) this.current = null;
  }

  log(line: string) {
    appendFileSync(join(this.opts.dir, "console.log"), `${stamp()} [${this.name}] ${line}\n`);
    if (this.opts.verbose) console.log(`      [${this.name}] ${line}`);
  }

  async page(): Promise<Page> {
    const handle: string = await this.call("GET", "/window");
    return new SafariPage(this, handle);
  }

  async newPage(url = "about:blank"): Promise<Page> {
    const { handle } = await this.chainOnly(async () => {
      // A new window needs a current one, and the page that closed was the current one.
      const open: string[] = await this.call("GET", "/window/handles");
      if (!this.current || !open.includes(this.current)) {
        await this.call("POST", "/window", { handle: open[0] });
        this.current = open[0]!;
      }
      return this.call<{ handle: string }>("POST", "/window/new", { type: "window" });
    });
    this.current = null;
    const page = new SafariPage(this, handle);
    await page.navigate(url);
    return page;
  }

  /** The window whose URL ends with `suffix`, once there is one: a window that a page opened by itself. */
  /** The windows of the session, with their addresses, for the log. */
  async windows(): Promise<string> {
    return this.chainOnly(async () => {
      const seen: string[] = [];
      for (const each of (await this.call("GET", "/window/handles")) as string[]) {
        await this.call("POST", "/window", { handle: each });
        this.current = each;
        seen.push(`${each.slice(0, 8)} ${await this.call("GET", "/url")}`);
      }
      return seen.join(" | ");
    });
  }

  record(message: string) {
    this.opts.record(message);
  }

  async openedPage(suffix: string): Promise<Page> {
    const handle = await until(`a window on …${suffix}`, () =>
      this.chainOnly(async () => {
        const open: string[] = await this.call("GET", "/window/handles");
        for (const each of open) {
          await this.call("POST", "/window", { handle: each });
          this.current = each;
          const url: string = await this.call("GET", "/url");
          if (url.endsWith(suffix)) return each;
        }
        return null;
      }),
    );
    return new SafariPage(this, handle);
  }

  private chainOnly<T>(command: () => Promise<T>): Promise<T> {
    const run = this.chain.then(command);
    this.chain = run.catch(() => {});
    return run;
  }

  async close() {
    await this.chainOnly(() => this.call("DELETE", "")).catch(() => {});
    await this.stopDriver();
  }
}

class SafariPage implements Page {
  constructor(
    private readonly browser: Safari,
    private readonly handle: string,
  ) {}

  private run<T>(command: () => Promise<T>) {
    return this.browser.exclusive(this.handle, command);
  }

  evaluate<T>(expression: string): Promise<T> {
    return this.run(async () => {
      const result = await this.browser.call<{ ok: boolean; error?: string; value?: unknown; console: string[] }>(
        "POST",
        "/execute/async",
        {
          script: WRAP(expression),
          args: [],
        },
      );
      for (const line of result.console) this.browser.log(line);
      if (!result.ok) throw new Error(result.error);
      return result.value as T;
    });
  }

  /** Safari waits for the load of the page: there is no way to go on before it. */
  goto(url: string) {
    return this.run(() => this.browser.call("POST", "/url", { url }));
  }

  navigate(url: string) {
    return this.goto(url);
  }

  reload() {
    return this.run(() => this.browser.call("POST", "/refresh", {}));
  }

  front() {
    return this.run(() => this.browser.call("POST", "/execute/sync", { script: "window.focus()", args: [] }));
  }

  /**
   * A click from the page script. The WebDriver element click of Safari can send no input event at all
   * to a window that does not have focus, and reports success.
   */
  async click(selector: string) {
    await this.run(() =>
      this.browser.call("POST", "/execute/sync", { script: "document.querySelector(arguments[0]).click()", args: [selector] }),
    );
  }

  /**
   * The WebDriver element click: a trusted click, which the page may open a tab with. Like `click`, it
   * sends no input event to a window without focus, so the window comes to the front first.
   */
  async tap(selector: string) {
    this.browser.record(`windows before the tap on ${selector}: ${await this.browser.windows()}`);
    await this.run(async () => {
      await this.browser.call("POST", "/execute/sync", { script: "window.focus()", args: [] });
      const frame = await this.browser.call("POST", "/element", { using: "css selector", value: "#site" });
      await this.browser.call("POST", "/frame", { id: frame });
      try {
        const target = await this.browser.call<Record<string, string>>("POST", "/element", {
          using: "css selector",
          value: selector,
        });
        await this.browser.call("POST", `/element/${target[ELEMENT]}/click`, {});
      } finally {
        await this.browser.call("POST", "/frame/parent", {});
      }
    });
    await Bun.sleep(1000);
    this.browser.record(`windows 1 s after the tap: ${await this.browser.windows()}`);
  }

  private original: { width: number; height: number } | null = null;

  async viewport(width: number | null) {
    await this.run(async () => {
      this.original ??= await this.browser.call("GET", "/window/rect");
      const size = width === null ? this.original! : { width, height: 800 };
      await this.browser.call("POST", "/window/rect", { width: size.width, height: size.height });
    });
  }

  /** The window closes: the tab is gone with its connections, as far as a viewer can tell. */
  async crash() {
    await this.close();
  }

  async close() {
    await this.run(() => this.browser.call("DELETE", "/window")).catch(() => {});
    this.browser.forget(this.handle);
  }
}

/** The key that WebDriver gives an element reference. */
const ELEMENT = "element-6066-11e4-a52e-4f735466cecf";

/** One WebDriver command: the `value` of the answer, or an error with the text Safari gave. */
async function request<T = unknown>(base: string, method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(150_000),
  });
  const answer: { value?: T & { error?: string; message?: string } } = await response.json().catch(() => ({}));
  if (!response.ok) {
    const value: { error?: string; message?: string } = answer.value ?? {};
    throw new Error(
      `safaridriver ${method} ${path.replace(/\/session\/[^/]+/, "")}: ${value.error ?? response.status}: ${value.message ?? ""}`,
    );
  }
  return answer.value as T;
}
