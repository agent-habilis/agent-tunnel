# agent-tunnel

Share a folder of static files, or a local HTTP server, as a website, peer
to peer. The provider is a terminal or a browser tab. A viewer opens a link
in a browser, with no install. The bytes go from the provider to the viewer
over WebRTC. The web server sends only the app: it never sees a byte of a
shared site.

Production: **https://agent-tunnel.net**

## Try it

1. Open https://agent-tunnel.net/app/.
2. Click **Try the sample site**, **Share a folder**, or **Share a live
   folder**.
3. Open the link in another browser, or on another device.

Keep the provider tab open: it is the server of the folder.

- **Share a folder** sends a snapshot of the folder at the time of the pick.
- **Share a live folder** reads each file at request time, so an edit on
  disk shows at the next reload. It needs the File System Access API
  (Chrome or Edge).

## Share from a terminal

```sh
agent-tunnel folder ./site     # a folder of static files
agent-tunnel port 3000         # a local HTTP server
```

Each command prints the link, and runs until ctrl-c.

- **`folder <dir>`** serves the folder with the HTTP rules below. An edit on
  disk reloads the open pages: a CSS edit swaps the styles in place, any
  other edit reloads the page. `--no-watch` turns this off.
- **`port [host:]port`** sends each request to a local server, as
  `docker run -p` names a port: `3000`, `127.0.0.1:3000`, `box.lan:8080`,
  `[::1]:3000`. The host defaults to `localhost`.

Both take `--relay`, `--web-url` and `--host-ice`; see `--help`.

### What a shared server can do

The shared site runs in a frame, and a service worker answers its requests
over the tunnel. So:

- Root-absolute URLs work: `/api/users`, `<a href="/about">`, and a
  redirect to `http://localhost:3000/next`.
- No cookies. A service worker cannot set or send them, so a cookie login
  does not work. A token in a header does.
- No WebSockets, so the hot reload of a dev server (Vite, Next) does not
  connect. The page itself loads.
- The server gets no `Referer`. An `Origin`, if one comes, is its own.
- A request body is held in full before it goes out, up to 256 MiB.

## Architecture

```mermaid
flowchart TD
  Page[Shared page in a frame] --> SW[Service worker]
  SW --> Shell[Shell]
  Shell --> Tunnel[wasm Tunnel]
  Tunnel ==>|QUIC over WebRTC| Provider[Provider: native or tab]
  Tunnel -.-|signalling| Relay[habilis-network relay and pkarr]
  Relay -.- Provider
  Web[Web server: app files only] -.-> Shell
```

### The parts

- **Web server** (`web/server.ts`): sends the home page, the shell, the
  service worker, the JS, and the wasm. It has no state, and it does not
  take part in a share.
- **Shell** (`web/src/shell.ts`): the page at the link. It holds 1 tunnel
  to the provider, shows the status bar, and shows the shared site in a
  frame.
- **Service worker** (`web/src/sw.ts`): catches each request of the frame
  and gives it to the shell. The shell sends the request over the tunnel
  and streams the response back.
- **wasm client** (`crates/agent-tunnel-wasm`): a habilis-network endpoint
  in the browser. It makes the WebRTC session, opens 1 QUIC stream per request,
  and decodes a compressed body.
- **Provider**: answers the requests from the folder, or from the local
  server.
  - Native: `crates/agent-tunnel`, a Rust binary.
  - Browser: the home page (`web/src/home.ts`), with the wasm `Provider`
    and the TS rules in `web/src/site.ts`.
- **Relay and pkarr**: the habilis-network relay carries the WebRTC
  signalling (the JSEP offer and answer). pkarr finds a provider from its
  endpoint id. If no WebRTC session is possible, the relay carries the QUIC
  connection.

### The link

```
https://agent-tunnel.net/app/<hash>/<path>
```

- `<hash>` is the provider's ticket in Base58Check: its endpoint id and,
  as an option, 1 relay URL.
- `<path>` is the page in the shared site. The address bar follows the
  page, so a reload or a copied link opens the same page.

### The wire protocol

`crates/agent-tunnel-proto` holds the protocol. 1 HTTP exchange is 1
bidirectional QUIC stream:

1. The viewer writes a framed request head (method, path, headers), then
   finishes its half of the stream.
2. The provider writes a framed response head (status, headers), then the
   body.
3. The end of the stream ends the body.

A frame is a 4-byte little-endian length, then JSON.

A folder provider also opens 1 unidirectional stream on each connection.
It writes 1 framed `Change`, `{"paths": ["/css/site.css"]}`, for each batch
of edits on disk. No paths means "something changed".

### Root-absolute URLs

The frame lives at `/app/_site/<hash>/<frame>/`, so `/api/x` in the shared
site would reach the web app. 2 places map it back below the frame:

- **Service worker**: a request whose client is a frame goes over that
  frame's tunnel, whatever its URL.
- **Web server**: a navigation of a frame (`sec-fetch-dest: iframe`) to a URL
  outside the frame prefix gets a 307 back below the frame its `Referer`
  names. The worker does not see a navigation outside its scope.

### HTTP rules

Both folder providers apply the same rules:

- A single byte range gets a 206, so audio and video can seek.
- A folder with no `index.html` gets an Apache-style file listing.
- A text body of 1 KiB or more goes out compressed: brotli or gzip from the
  native provider, gzip from a browser provider.

A port provider passes the server's answer through. It compresses a text
body by the same rule when the server did not, except an event stream.

The Rust code and the TS code run the same case tables in `fixtures/`
(`listing-cases.json`, `encoding-cases.json`).

## Repo layout

- `crates/agent-tunnel-proto`: the wire protocol, the ticket, the relays.
- `crates/agent-tunnel`: the native provider: `folder` and `port`.
- `crates/agent-tunnel-wasm`: the browser client and the browser provider.
- `web/`: the web server, the pages, and the TS code.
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
