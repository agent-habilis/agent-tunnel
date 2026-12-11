// The native provider: `agent-tunnel folder <dir>` or `agent-tunnel port <target>`.

import { Proc, type ProcOptions } from "./proc";

export class Provider {
  readonly link: string;

  private constructor(
    readonly proc: Proc,
    link: string,
  ) {
    this.link = link;
  }

  /** Start the provider, and resolve once it prints its link. */
  static async start(name: string, binary: string, args: string[], webUrl: string, opts: ProcOptions): Promise<Provider> {
    const proc = new Proc(name, [binary, ...args, "--web-url", webUrl], opts);
    const [, link] = await proc.waitFor(/open {2}(\S+)/);
    return new Provider(proc, link!);
  }

  stop(graceMs?: number) {
    return this.proc.stop(graceMs);
  }
}
