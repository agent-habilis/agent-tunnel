// 1 child process of a run: its output goes to a log file, line by line, with time and a tag,
// and a scenario can wait for a line.

import { appendFileSync } from "node:fs";
import type { Subprocess } from "bun";

import { markedEnv } from "./sandbox";
import { stamp, until } from "./wait";

export type ProcOptions = {
  runId: string;
  /** The file that gets each line of stdout and stderr. */
  logFile: string;
  /** Echo each line to the console too. */
  verbose?: boolean;
  /** Where lifecycle lines go (spawn, pid, exit): the scenario's runner log. */
  record: (message: string) => void;
  env?: Record<string, string>;
  cwd?: string;
  /**
   * How to signal the child, in place of a local signal. A remote child (lib/remote.ts) sits
   * behind a local ssh, which a local signal would only cut off.
   */
  signal?: (signal: Signal) => void;
};

/** The signals a scenario sends: stop, kill, hang up, and pause (STOP) and resume (CONT). */
export type Signal = "INT" | "TERM" | "HUP" | "KILL" | "STOP" | "CONT";

export class Proc {
  private readonly proc: Subprocess<"ignore", "pipe", "pipe">;
  private text = "";

  constructor(
    readonly name: string,
    cmd: string[],
    private readonly opts: ProcOptions,
  ) {
    this.proc = Bun.spawn(cmd, {
      cwd: opts.cwd,
      env: markedEnv(opts.runId, opts.env),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    opts.record(`spawn ${name} pid ${this.proc.pid}: ${cmd.join(" ")}`);
    void this.pump(this.proc.stdout, "out");
    void this.pump(this.proc.stderr, "err");
    void this.proc.exited.then((code) =>
      opts.record(`exit ${name} pid ${this.proc.pid}: code ${code} signal ${this.proc.signalCode}`),
    );
  }

  /** 1 reader per stream for the whole life of the child: a reader that stops would close the pipe. */
  private async pump(stream: ReadableStream<Uint8Array>, kind: "out" | "err") {
    const decoder = new TextDecoder();
    let rest = "";
    for await (const chunk of stream) {
      const part = decoder.decode(chunk, { stream: true });
      if (kind === "out") this.text += part;
      rest += part;
      const lines = rest.split("\n");
      rest = lines.pop()!;
      for (const line of lines) this.line(kind, line);
    }
    if (rest) this.line(kind, rest);
  }

  private line(kind: string, line: string) {
    appendFileSync(this.opts.logFile, `${stamp()} [${this.name}] ${kind} | ${line}\n`);
    if (this.opts.verbose) console.log(`      [${this.name}] ${line}`);
  }

  get running(): boolean {
    return this.proc.exitCode === null && this.proc.signalCode === null;
  }

  /** Wait for a line of stdout that matches `pattern`, and return the match. */
  waitFor(pattern: RegExp, timeoutMs = 60_000): Promise<RegExpExecArray> {
    return until(
      `${this.name} prints ${pattern}`,
      () => {
        const match = pattern.exec(this.text);
        if (!match && !this.running) throw new Error(`${this.name} exited before it printed ${pattern}`);
        return match;
      },
      timeoutMs,
    );
  }

  /** Has stdout printed `pattern` since the start, or since the offset? */
  printed(pattern: RegExp, from = 0): boolean {
    return pattern.test(this.text.slice(from));
  }

  /** The length of stdout so far: an offset for `printed`. */
  mark(): number {
    return this.text.length;
  }

  get exitCode(): number | null {
    return this.proc.exitCode;
  }

  /**
   * Freeze the child (SIGSTOP), or let it go on (SIGCONT): a provider that hangs, as on a laptop
   * that sleeps. Its connections stay open, and its peers hear nothing.
   */
  pause(paused: boolean) {
    this.opts.record(`${paused ? "pause" : "resume"} ${this.name}`);
    this.send(paused ? "STOP" : "CONT");
  }

  send(signal: Signal) {
    if (this.opts.signal) this.opts.signal(signal);
    else this.proc.kill(`SIG${signal}`);
  }

  /** SIGINT, then SIGKILL after `graceMs`. Resolves when the child is gone. */
  async stop(graceMs = 5_000) {
    if (!this.running) return;
    this.send("INT");
    const exited = await Promise.race([this.proc.exited.then(() => true), Bun.sleep(graceMs).then(() => false)]);
    if (!exited) {
      this.opts.record(`${this.name} ignored SIGINT for ${graceMs}ms: SIGKILL`);
      this.send("KILL");
      // A remote child is gone; its ssh may still wait on the connection.
      this.proc.kill("SIGKILL");
      await this.proc.exited;
    }
  }
}
