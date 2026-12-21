// The web app server: 1 per run, shared by the scenarios. With E2E_WEB_EXTERNAL=1 and
// E2E_WEB_PORT, a server that already runs there is used instead, for example the Docker image.

import { join } from "node:path";

import { REPO_ROOT } from "./build";
import { Proc, type ProcOptions } from "./proc";
import { freePort, until } from "./wait";

export type Web = { url: string; stop(): Promise<void> };

export async function startWeb(opts: ProcOptions): Promise<Web> {
  if (process.env.E2E_WEB_EXTERNAL === "1") {
    const url = `http://localhost:${Number(process.env.E2E_WEB_PORT ?? 3000)}`;
    await until(`a web server at ${url}`, () =>
      fetch(`${url}/`).then(
        (r) => r.ok,
        () => false,
      ),
    );
    console.log(`web · external ${url}`);
    return { url, stop: async () => {} };
  }
  const port = Number(process.env.E2E_WEB_PORT ?? freePort());
  const proc = new Proc("web", ["bun", join(REPO_ROOT, "web", "src", "server", "dev.ts")], {
    ...opts,
    env: { PORT: String(port) },
  });
  await proc.waitFor(/agent-tunnel web on/);
  const url = `http://localhost:${port}`;
  console.log(`web · ${url}`);
  return { url, stop: () => proc.stop() };
}
