# Contributing

Also see [e2e/README.md](e2e/README.md) for the end-to-end scenarios.

## Repo layout

- `crates/agent-tunnel-proto`: the wire protocol, the ticket, the relays.
- `crates/agent-tunnel`: the native provider: `folder` and `port`.
- `crates/agent-tunnel-wasm`: the browser client and the browser provider.
- `web/`: the web server, the pages, and the TS code. In `web/src/`: the
  entry points (`home.tsx`, `shell.ts`, `sw.ts`), `pages/` (a screen each),
  `components/` (the parts they share), `utils/` (the libraries), on
  [visage-dom](https://github.com/agent-habilis/visage), vendored in
  `web/vendor/visage-dom/`.
- `scripts/`: setup, the wasm build, and the fixture generator.
- `e2e/`: the end-to-end tests: real providers, the web app, headless Chrome.
- `tasks/`: the `cargo task` runner: the CI gate and the dev tasks.
- `fixtures/`: the sample site and the shared case tables.

## Run from source

Prerequisites:

- [rustup](https://rustup.rs). The pinned nightly in `rust-toolchain.toml`
  installs at the first build.
- [Bun](https://bun.sh).
- On macOS: `brew install llvm`. Apple clang cannot compile C to wasm.

Build the app and start the web server:

```sh
cargo task web-wasm         # the pinned wasm-bindgen into .tools/, then the build
bun web/server.ts           # http://localhost:3000/app/
```

Share a folder from a terminal:

```sh
cargo task run folder fixtures/site
```

The command prints the link. The link opens the production site,
https://agent-tunnel.net. To open the link on the local web server, add
`--web-url http://localhost:3000`.

### The whole workflow, from another machine

`cargo task dev` builds the wasm and the provider, serves the web app, and
shares `fixtures/site` with a link on that web app. Ctrl-C stops all of it.

```sh
cargo task dev                       # http://localhost:3000
cargo task dev --tailnet             # https://<this machine>.<tailnet>.ts.net:3000
cargo task dev --tailnet folder ~/x  # args after the options go to agent-tunnel
```

`--tailnet` puts the web app on this machine's tailnet name with
`tailscale serve`, over HTTPS and for the tailnet only, so another machine of
the tailnet opens the printed link. HTTPS, because a browser runs the service
worker of the viewer page on HTTPS or `localhost` only. The tailnet needs HTTPS
certificates on (the DNS page of the Tailscale admin console). The browsers
still meet on the public relay, so both machines need the internet.

Install the binary from the checkout into `~/.cargo/bin`:

```sh
cargo task install
```

## Docker

The image serves the web app on port 3000. Production runs this image
behind a Cloudflare tunnel.

```sh
docker build -t agent-tunnel-web .
docker run --rm -p 3000:3000 agent-tunnel-web
```

## Tests

`cargo task` runs every layer. `cargo task --help` lists the tasks.

```sh
cargo task ci       # the gate: what CI runs
cargo task e2e      # end to end, see e2e/README.md
```

The gate, in order:

| Step | Task | What it checks |
| --- | --- | --- |
| Names | `cargo task naming` | snake_case inside a crate, kebab-case elsewhere |
| Format | `cargo task fmt` | rustfmt, both workspaces |
| Lints | `cargo task lint` | clippy with `-D warnings`, native and wasm32 |
| Tests | `cargo task test` | the Rust unit and integration tests |
| Docs | `cargo task doc` | rustdoc with `-D warnings`: no broken link |
| Advisories | `cargo task audit` | RustSec, both lockfiles (`deny.toml`) |
| Web | `cargo task web` | `tsc` and `bun test` for `web/` |

`cargo task coverage` reports test coverage with cargo-llvm-cov.

CI runs the gate in `.github/workflows/ci.yml`, and the e2e suite in
`.github/workflows/e2e.yml`. The e2e tests need Google Chrome and the
internet.
