// The native provider: `agent-tunnel folder <dir>` or `agent-tunnel port <target>`, here or, in
// a remote run, on the remote host (lib/remote.ts).

import { Proc, type ProcOptions } from "./proc";
import { REMOTE, REMOTE_BINARY, remoteArgv, remoteKill } from "./remote";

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
    if (REMOTE) return Provider.startRemote(name, args, webUrl, opts);
    const proc = new Proc(name, [binary, ...args, "--web-url", webUrl], opts);
    const [, link] = await proc.waitFor(/open {2}(\S+)/);
    return new Provider(proc, link!);
  }

  /** The provider on the remote host. `args` already name its paths there. */
  private static async startRemote(name: string, args: string[], webUrl: string, opts: ProcOptions): Promise<Provider> {
    // Set once the remote host prints it; the signal handler reads it.
    const remote: { pid?: string } = {};
    const proc = new Proc(name, remoteArgv(name, [REMOTE_BINARY, ...args, "--web-url", webUrl]), {
      ...opts,
      signal: (signal) => {
        if (remote.pid) remoteKill(remote.pid, signal);
      },
    });
    remote.pid = (await proc.waitFor(/^PID (\d+)$/m))[1];
    opts.record(`${name} runs on ${REMOTE} as pid ${remote.pid}`);
    // The first build of a provider on a small host, and its relay, can be slow.
    const [, link] = await proc.waitFor(/open {2}(\S+)/, 120_000);
    return new Provider(proc, link!);
  }

  stop(graceMs?: number) {
    return this.proc.stop(graceMs);
  }
}
