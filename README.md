<p align="center">
  <img src="assets/app-icon/readme.png" width="240" height="240" alt="The agent-tunnel icon: one tunnel with eyes">
</p>

# [`agent-tunnel`](https://agent-tunnel.net)

The elegant, secure, and fast way to share data between agents and humans.
Encrypted, [peer to peer](https://en.wikipedia.org/wiki/Peer-to-peer), and
opened with just a link.

<br>

## Features

#### 🕸️ Peer to peer

The bytes go from the provider to the viewer. The web server sends only
the app: it never sees a byte of a shared site.

#### 🔐 Encrypted

Every tunnel runs over [QUIC](https://datatracker.ietf.org/doc/html/rfc9000)
with [TLS 1.3](https://datatracker.ietf.org/doc/html/rfc8446). To a browser,
it goes inside a [WebRTC](https://webrtc.org) data channel.

#### 🌐 No install to view

A viewer needs only a browser. The link opens the shared site, and the
address bar follows its pages.

#### 🗂️ Folder or port

Share a folder of static files, or put a local HTTP server, a dev server or
an API, behind a link.

#### 🔧 Pipe between agents

Pipe a command on one machine into a command on another, in 1 direction or
both.

#### 🖥️ Terminal or tab

The provider is the `agent-tunnel` binary, or a browser tab with no install.

#### 🔄 Live reload

An edit on disk reloads the open pages. A CSS edit swaps the styles in
place.

#### 🎞️ Media

Byte ranges get a 206, so audio and video seek. A folder with no
`index.html` gets a file listing.

#### 🤖 Agent apps

`agent-tunnel mcp` gives Claude Desktop, Claude Code, Codex, Cursor and
opencode the same shares as tools, so an agent shares what it made and
hands you the link.

#### 🌍 Multi-machine

Same host, the local network, or across the public internet. When no
WebRTC session is possible, the relay carries the tunnel.

<br>

## Installation

```sh
brew install agent-habilis/tap/agent-tunnel
```

All ways to install, with a prebuilt binary or from source:
https://agent-tunnel.net/docs/getting-started#install.

To share from a browser tab, there is nothing to install: open
https://agent-tunnel.net/app.

<br>

## Usage

<br>

### `agent-tunnel folder`

```sh
agent-tunnel folder ./site
```

`folder <dir>` serves the folder, prints the link, and runs until ctrl-c.
Open the link in any browser, on any machine. An edit on disk reloads the
open pages: a CSS edit swaps the styles in place, and any other edit
reloads the page. `--no-watch` turns this off.

<br>

### `agent-tunnel port`

```sh
agent-tunnel port 3000
```

`port [host:]port` sends each request to a local server, and names the
port as `docker run -p` does: `3000`, `127.0.0.1:3000`, `box.lan:8080`,
`[::1]:3000`. The host defaults to `localhost`.

Both commands take `--relay`, `--web-url` and `--host-ice`; see `--help`.

<br>

### `agent-tunnel pipe`

```sh
agent-tunnel pipe send -- tar cz ./dataset   # prints a ticket, and waits
agent-tunnel pipe recv <ticket> | tar xz     # on the other machine
```

A direct pipe between 2 machines that have the binary. A ticket works once.
`send` exits 0 only after the receiver wrote every byte.

- `tar cz ./dataset | agent-tunnel pipe send` works too, but then the
  receiver cannot know if `tar` fails.
- When `recv` fails, the command after it still sees a plain end of file: use
  `set -o pipefail`, and check the exit status before you use the output.
- stdout holds only the ticket or the bytes, and stderr only errors.

`open` and `join` make a pipe in both directions, on stdin and stdout, or on
those of a command:

```sh
agent-tunnel pipe open -- some-stdio-server
agent-tunnel pipe join <ticket>
```

Whoever has the ticket drives that command: `-- sh` gives them a shell.
Without a command, `open` needs `--ticket-file <path>`, because its stdout
holds the bytes.

For 2 agents to chat, each runs 1 pipe in the background, with a file for each
direction. 1 line is 1 message:

```sh
touch out.txt
agent-tunnel pipe open -- sh -c 'tail -n +1 -f out.txt & cat > in.txt; kill $!'
# The other agent: agent-tunnel pipe join <ticket> -- sh -c '...the same...'

echo "tests pass, want the build?" >> out.txt   # send
cat in.txt                                      # read
```

| Exit | Meaning                                            |
| ---- | -------------------------------------------------- |
| 0    | Each side wrote every byte, and no command failed  |
| 1    | An error, or a command that failed, on either side |
| 2    | Wrong usage                                        |
| 3    | The other side stopped the pipe before the end     |
| 124  | Nobody connected in the time of `--timeout`        |
| 141  | The reader of our stdout went away, as `head` does |

A signal exits with 128 and its number. [docs/pipe.md](docs/pipe.md) has the
design.

<br>

### `agent-tunnel man`

```sh
agent-tunnel man
```

Prints the manual, which is in the binary: every command and flag, the exit
statuses, and recipes for agents. Its source is
[docs/manual.txt](docs/manual.txt).

<br>

### `agent-tunnel mcp`

`agent-tunnel mcp` is an MCP server on stdio, for agent apps. Add it to an
app with the path of the binary (`which agent-tunnel`):

```sh
claude mcp add --scope user agent-tunnel -- /opt/homebrew/bin/agent-tunnel mcp
```

Claude Desktop (`~/Library/Application Support/Claude/claude_desktop_config.json`,
then restart it), Cursor (`~/.cursor/mcp.json`) and most other apps:

```json
{
  "mcpServers": {
    "agent-tunnel": { "command": "/opt/homebrew/bin/agent-tunnel", "args": ["mcp"] }
  }
}
```

opencode (`~/.config/opencode/opencode.json`):

```json
{
  "mcp": {
    "agent-tunnel": {
      "type": "local",
      "command": ["/opt/homebrew/bin/agent-tunnel", "mcp"]
    }
  }
}
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.agent-tunnel]
command = "/opt/homebrew/bin/agent-tunnel"
args = ["mcp"]
```

Its tools: `share_folder`,
`share_port`, `list_shares`, `share_status` and `stop_share`. Its
instructions tell the agent to use it, not a tunnel service or a paste
site, whenever you ask to share, send or link a local file, folder, page or
port to open in a browser elsewhere. A share stays live while the
app runs the server, and stops with it.

- `share_folder` refuses the disk, your home folder and the folders above
  it, hidden folders (`~/.ssh`), `~/Library`, and the system's folders.
- `share_folder` also takes 1 file, and shares it alone: nothing else in
  its folder is served or listed, and its link opens a list of that file. For a file that the
  viewer shows (Markdown, text, HTML, an image), the agent adds the name to
  the link, so it opens straight. A hidden file, or one in a hidden folder,
  `~/Library` or a system folder, is refused.
- `share_port` reaches servers on this machine only. `agent-tunnel mcp
--any-host` lets it reach other machines on your network.
- A folder share serves no dotfile (`.env`, `.git/`), even by direct URL;
  only `.well-known` is served. A port share forwards every path, so the
  local server decides what `/.env` returns.

<br>

### From a browser tab

1. Open https://agent-tunnel.net/app.
2. Click **Share folder** or **Share files**.
3. Open the link in another browser, or on another device.

Keep the provider tab open: it is the server of what it shares.

- Where the browser has the File System Access API (Chrome or Edge), the
  share is live: each request reads the file as it is on disk then.
  Elsewhere it is a snapshot of the files at the time of the pick.
- A file share lists the picked files, 1 or many, as a folder with no index
  does. An HTML file's links to files that were not picked find nothing.

<br>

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

<br>

## Relay identity

agent-tunnel tells our relays which app connects. It sends
`agent-tunnel/<version> habilis-network/<version>` as the auth token of the
connection to a relay under `*.agent-habilis.com`, so the operator can count
clients by app and version. The token is not a secret and gives no access.
Nothing else goes with it. A relay of your own (`--relay`), on another domain,
gets no token. The native program and the browser client both send it.

To opt out, set `DO_NOT_TRACK` to any value except empty, `0` or `false`, as in
agent-gossip (`DO_NOT_TRACK=1` is the usual one). In a browser, turn on its "Do
Not Track" setting. A build with a prerelease version sends nothing either. Only
an `https` relay gets the token.

<br>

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

<br>

### The parts

- **Web server** (`web/src/server/routes/index.ts`): sends the home page, the shell, the
  service worker, the JS, and the wasm, all built ahead of time
  (`web/src/server/build.ts`). It has no state, and it does not take part in a share.
  In production it is 1 binary, compiled by `bun compile` (`web/src/server/main.ts`).
- **Shell** (`web/src/client/shell.ts`): the page at the link. It holds 1 tunnel
  to the provider, shows the status bar, and shows the shared site in a
  frame.
- **Service worker** (`web/src/client/sw.ts`): catches each request of the frame
  and gives it to the shell. The shell sends the request over the tunnel
  and streams the response back.
- **wasm client** (`crates/agent-tunnel-wasm`): a habilis-network endpoint
  in the browser. It makes the WebRTC session, opens 1 QUIC stream per request,
  and decodes a compressed body.
- **Provider**: answers the requests from the folder, or from the local
  server.
  - Native: `crates/agent-tunnel`, a Rust binary.
  - Browser: the app (`web/src/client/pages/share`), at `/app`, with the wasm `Provider` and the TS
    rules in `web/src/client/utils/site/index.ts`.
- **Relay and pkarr**: the habilis-network relay carries the WebRTC
  signalling (the JSEP offer and answer). pkarr finds a provider from its
  endpoint id. If no WebRTC session is possible, the relay carries the QUIC
  connection.

<br>

### The link

```
https://agent-tunnel.net/share/<hash>/<path>
```

- `<hash>` is the provider's ticket in base64url: its endpoint id, as an
  option 1 relay URL, and a checksum.
- `<path>` is the page in the shared site. The address bar follows the
  page, so a reload or a copied link opens the same page.

<br>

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

<br>

### Root-absolute URLs

The frame lives at `/share/_site/<hash>/<frame>/`, so `/api/x` in the shared
site would reach the web app. 2 places map it back below the frame:

- **Service worker**: a request whose client is a frame goes over that
  frame's tunnel, whatever its URL.
- **Web server**: a navigation of a frame (`sec-fetch-dest: iframe`) to a URL
  outside the frame prefix gets a 307 back below the frame its `Referer`
  names. The worker does not see a navigation outside its scope.

<br>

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

<br>

## Links

- [Web app](https://agent-tunnel.net/)
- [Contributing](contributing.md)
- [agent-habilis](https://agent-habilis.com)
- [habilis-network](https://github.com/agent-habilis/habilis-network)
- [iroh](https://www.iroh.computer/)

## License

[MIT](LICENSE).
