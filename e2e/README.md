# agent-tunnel e2e

End-to-end tests on this machine: real `agent-tunnel` providers, the real web app
(`web/src/server/dev.ts`), and headless Chrome as the viewer, and as the provider tab. The tests are in
Bun and TypeScript, and drive Chrome over the DevTools protocol with Bun's own WebSocket, so no
test library is needed.

## Run

```sh
bun install                       # at the root: the workspace, with visage over SSH
cd e2e
bun run.ts all                    # build, then every scenario
bun run.ts folder-reload port     # some scenarios: by name, or a prefix (`port` = every port-*)
bun run.ts list                   # every scenario, with what it checks
bun run.ts all --shard 2/3        # 1 of 3 shards, as CI runs them
```

| Flag         | What it does                                                  |
| ------------ | ------------------------------------------------------------- |
| `--no-build` | Reuse the built provider and wasm client; skip the build.     |
| `--verbose`  | Stream each process's output and each browser's console live. |
| `--keep`     | Keep `/tmp/agent-tunnel-e2e/<runId>/` after the run.          |

| Env                  | What it does                                                                        |
| -------------------- | ----------------------------------------------------------------------------------- |
| `CHROME`             | The Chrome binary. Default: the macOS app path.                                     |
| `E2E_WEB_PORT`       | The web server's port. Default: a free port.                                        |
| `E2E_WEB_EXTERNAL=1` | Use a web server that runs already on `E2E_WEB_PORT`, for example the Docker image. |
| `CI`                 | Run Chrome without its sandbox, which a CI runner's AppArmor blocks.                |
| `E2E_REMOTE`         | An ssh host: run every provider there. See [Remote providers](#remote-providers).   |

The exit code is 0 if every scenario passed, 1 if one failed, and 2 for an error or leftovers.

Needs Google Chrome and the internet: a browser meets a provider on one of our public relays.

## Rules

- A run builds from this checkout first, unless you pass `--no-build`: `cargo build -p
agent-tunnel`, and the wasm client (`scripts/build-wasm.ts`) when its sources are newer than
  its build. It never uses an `agent-tunnel` on `PATH`.
- CI runs 3 shards on 3 runners, and the check `e2e` needs all 3. `lib/shard.ts` splits the
  scenarios by the seconds of the long ones. A new scenario runs with no entry there.
- 1 web server per run. Each scenario gets its own providers and fresh Chrome profiles, so no
  service worker, cache or storage carries over.
- All test files live under `/tmp/agent-tunnel-e2e/<runId>/`, Chrome profiles too.
- Each process a run starts (provider, web server, Chrome) carries `AGENT_TUNNEL_E2E=<runId>` in
  its env.
- **Start of run:** kill every process that has the marker and remove `/tmp/agent-tunnel-e2e/`
  and `e2e/logs/`, so an earlier run that crashed can't clash with this one.
- **End of run** (also on error, Ctrl-C and SIGTERM): SIGINT every process, SIGKILL after 5 s,
  remove the run folder, and check that 0 processes and 0 files are left.

## Remote providers

`--remote <ssh host>` runs every provider on that host and every viewer here. Any machine that
ssh reaches works, a Tailscale name too. A host in another country makes each scenario cross a
real distance, NAT and network:

```sh
cargo task e2e --remote <host> all
cargo task e2e --remote <host> browser-live folder-reload
```

`cargo task` first mirrors this checkout to `~/Developer/agent-habilis/agent-tunnel` on the host
(rsync, without `target/` and `node_modules/`), and builds the provider there, so the host runs
the code under test. Then it runs the suite with `E2E_REMOTE=<host>`. `E2E_REMOTE=<host> bun
run.ts …` skips the sync and the build.

- **Native provider:** runs on the host over ssh. A shared folder is rsynced there first, and each
  edit (`ctx.write`) is pushed after.
- **Port scenarios:** the local app stays here, and a reverse forward makes `port <n>` on the
  host reach it. Only the provider's upstream hop goes over ssh.
- **Provider tab** (the browser named `provider`): runs in the host's Chromium, driven through
  a forward of its DevTools port. A reverse forward of the web server lets it load the app as
  `localhost`.

The traffic under test (the relay and WebRTC) never goes over ssh.

The host needs ssh with a key (no password prompt), rustup, Chromium, rsync and bash. `RUST_LOG`
is passed to a remote provider.

| Env                 | What it does                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------ |
| `E2E_REMOTE_BINARY` | The provider on the host. Default: `~/Developer/agent-habilis/agent-tunnel/target/debug/agent-tunnel`. |
| `E2E_REMOTE_CHROME` | The Chromium on the host. Default: `chromium`.                                                         |

The remote files live under `/tmp/agent-tunnel-e2e-remote/`. Each remote process has its argv[0]
there, so the start and the end of a run stop every one of them, and delete the folder.

## Logs

Each scenario writes, under its run folder:

| File                    | What it holds                                                                   |
| ----------------------- | ------------------------------------------------------------------------------- |
| `runner.log`            | Each step, spawn (pid and command), and exit, with wall-clock and elapsed time. |
| `<provider>.log`        | The provider's stdout and stderr, one line per line, with time and tag.         |
| `<browser>/console.log` | The browser's console and uncaught exceptions.                                  |

The run folder also holds `web.log`, the web server's output.

When a scenario fails, the runner prints the error and the tail of each log, and copies the logs
and `error.txt` to `e2e/logs/<runId>/<scenario>/`. That folder outlives the `/tmp` cleanup and is
gitignored. The next run clears it. CI uploads it per shard, as the `e2e-logs-1` to
`e2e-logs-3` artifacts.

## Scenarios

`bun run.ts list` prints them. 3 groups:

- `folder-*`: `agent-tunnel folder`, the sample site in `fixtures/site`: rendering, redirects,
  media over byte ranges, the gallery and deep links, listings, 2 tabs, the bar, a provider
  stop, hot reload, and long text.
- `port-*`: `agent-tunnel port`, against a local app (`lib/port-app.ts`) that uses
  root-absolute URLs everywhere.
- `browser-*`: a provider tab on the page of the app, viewed by a second Chrome: the sample site, a
  live folder, picked files, Stop sharing, and a crashed tab.

## Write a scenario

Add `scenarios/NN-name.ts`:

```ts
import { viewSample } from "../lib/setup";
import type { Scenario } from "../lib/scenario";
import { click, h1Is } from "../lib/viewer";

export default {
  name: "folder-my-case",
  checks: "one line: what it proves",
  async run(ctx) {
    const { page } = await viewSample(ctx);
    ctx.log("open the docs");
    await click(page, 'a[href="docs/"]');
    await h1Is(page, "Docs");
  },
} satisfies Scenario;
```

- `ctx.provider(name, args)` starts `agent-tunnel <args>` and waits for its link;
  `ctx.chrome(name)` launches a fresh browser; `ctx.folder(name, files)` makes a folder to share;
  `ctx.adopt(server)` stops a local server at teardown.
- `lib/viewer.ts` reads a viewer (the bar, the frame); `lib/sample.ts` checks the sample site.
- A scenario fails at its first broken `assert`. `until(what, probe)` waits for a value;
  `holds(check, what, ms)` proves that something stays true for a while.
