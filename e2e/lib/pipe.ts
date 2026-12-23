// `agent-tunnel pipe` ends, on this machine, through the real relays. In a remote run too: a pipe
// has no browser, and both ends run here.

import { join } from "node:path";

import { markedEnv } from "./sandbox";
import type { Context } from "./scenario";
import { until } from "./wait";

export type Ended = { code: number; stdout: Uint8Array; stderr: string };

export class PipeEnd {
  private readonly out: string;
  private readonly proc;

  constructor(
    private readonly ctx: Context,
    private readonly name: string,
    args: string[],
    stdin: Uint8Array | "ignore" | "pipe" = "ignore",
  ) {
    this.out = join(ctx.dir, `${name}.out`);
    this.proc = Bun.spawn([ctx.opts.binary, "pipe", ...args], {
      cwd: ctx.dir,
      env: markedEnv(ctx.opts.runId),
      stdin,
      stdout: Bun.file(this.out),
      stderr: "pipe",
    });
    ctx.record(`spawn ${name} pid ${this.proc.pid}: pipe ${args.join(" ")}`);
  }

  /** The ticket, once stdout has its line. */
  ticket(): Promise<string> {
    return until(`${this.name} prints a ticket`, async () => {
      const text = await Bun.file(this.out).text();
      if (!text && this.proc.exitCode !== null) throw new Error(`${this.name} exited with no ticket`);
      return /^(pipe_[\w-]+)\n$/.exec(text)?.[1];
    });
  }

  /** Wait until stdout has this text: the bytes flow. */
  async receives(text: string) {
    await until(`${this.name} receives ${JSON.stringify(text)}`, async () => (await Bun.file(this.out).text()) === text);
  }

  /** Write to a stdin that is a `pipe`, and leave it open. */
  async write(text: string) {
    const { stdin } = this.proc;
    if (!stdin || typeof stdin === "number") throw new Error(`the stdin of ${this.name} is not a pipe`);
    stdin.write(text);
    await stdin.flush();
  }

  kill(signal: "SIGTERM" | "SIGKILL") {
    this.proc.kill(signal);
  }

  async ended(): Promise<Ended> {
    const [code, stderr] = await Promise.all([this.proc.exited, new Response(this.proc.stderr).text()]);
    this.ctx.record(`exit ${this.name}: code ${code} stderr ${JSON.stringify(stderr)}`);
    return { code, stdout: await Bun.file(this.out).bytes(), stderr };
  }
}
