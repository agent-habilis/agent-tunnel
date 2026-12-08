# agent-tunnel

Share a folder of static files as a website, peer to peer. The provider is
a terminal or a browser tab. A viewer opens a link in a browser, with no
install. The files go from the provider to the viewer over WebRTC. The web
server sends only the app: it never sees a byte of a shared folder.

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
- **Provider**: answers the requests from the folder.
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

### HTTP rules

Both providers apply the same rules:

- A single byte range gets a 206, so audio and video can seek.
- A folder with no `index.html` gets an Apache-style file listing.
- A text body of 1 KiB or more goes out compressed: brotli or gzip from the
  native provider, gzip from a browser provider.

The Rust code and the TS code run the same case tables in `fixtures/`
(`listing-cases.json`, `encoding-cases.json`).

## Repo layout

- `crates/agent-tunnel-proto`: the wire protocol, the ticket, the relays.
- `crates/agent-tunnel`: the native provider.
- `crates/agent-tunnel-wasm`: the browser client and the browser provider.
- `web/`: the web server, the pages, and the TS code.
- `scripts/`: setup, the wasm build, and the e2e tests.
- `fixtures/`: the sample site and the shared case tables.

## Run from source

Prerequisites:

- [rustup](https://rustup.rs). The pinned nightly in `rust-toolchain.toml`
  installs at the first build.
- [Bun](https://bun.sh).
- On macOS: `brew install llvm`. Apple clang cannot compile C to wasm.

Build the app and start the web server:

```sh
bun scripts/setup.ts        # the pinned wasm-bindgen, into .tools/
bun scripts/build-wasm.ts
bun web/server.ts           # http://localhost:3000/app/
```

Share a folder from a terminal:

```sh
cargo run --release -p agent-tunnel -- serve fixtures/site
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

```sh
cargo test --workspace
bun test web
bun scripts/e2e.ts           # native provider, headless Chrome viewers
bun scripts/e2e-browser.ts   # browser provider, headless Chrome
```

The e2e tests need Google Chrome. To run them against a web server that
runs already, for example the Docker image, set `E2E_WEB_EXTERNAL=1` and
`E2E_WEB_PORT`.
