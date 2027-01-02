# `agent-tunnel pipe`: spec

Status: implemented in `crates/agent-tunnel/src/pipe`.

A direct, encrypted byte pipe between 2 machines, so an agent can pipe a unix
command into a command of another agent. The same pipe carries a chat.

| Command                   | Use                                        |
| ------------------------- | ------------------------------------------ |
| `pipe send` / `pipe recv` | 1 transfer, 1 direction                    |
| `pipe open` / `pipe join` | 1 stream in both directions, chat included |

Not in v1: a `msg` command, MCP tools for the bytes, more than 1 receiver,
resume after a lost connection, a pipe to a browser.

## Commands

```sh
# 1 direction. The sender prints the ticket.
tar cz ./dataset | agent-tunnel pipe send
agent-tunnel pipe recv <ticket> | tar xz

# 1 direction, and the receiver learns if the command fails.
agent-tunnel pipe send -- pg_dump mydb

# 2 directions, on stdin and stdout.
agent-tunnel pipe open --ticket-file ./ticket
agent-tunnel pipe join <ticket>

# 2 directions, on the stdin and stdout of a command.
agent-tunnel pipe open -- some-stdio-server
agent-tunnel pipe join <ticket> -- some-client
```

Options of `send` and `open`:

- `--relay <url>`: as in `folder` and `port`.
- `--ticket-file <path>`: write the ticket there, not on stdout.
- `--timeout <duration>`: stop if nobody connects in that time. Default: wait
  until a signal, as a share does.

`open` without `--` requires `--ticket-file`, because its stdout carries the
bytes of the peer. The file is created with mode 0600, is refused if it exists
(a stale ticket would mislead the reader), and is removed on exit.

A command after `--` runs directly, with no shell. It starts only when the peer
is accepted, so a dump does not run for nobody.

## Output

stderr is for errors only. There is no progress and no status line.

| Command             | stdout                      |
| ------------------- | --------------------------- |
| `send`, `open -- …` | the ticket, 1 line          |
| `recv`              | the bytes, and nothing else |
| `open`, `join`      | the bytes, and nothing else |
| `join -- …`         | nothing                     |

With `--ticket-file`, `send` and `open -- …` print nothing. The stderr of a
command after `--` passes through as it is.

No relay reached is an error. (`Provider::spawn` prints a warning on stdout and
goes on: a pipe must not reuse that path.)

| Exit  | Meaning                                                               |
| ----- | --------------------------------------------------------------------- |
| 0     | Every byte arrived and was written, in each direction that is used    |
| 1     | An error: bad ticket, refused, lost connection, a command that failed |
| 2     | Wrong usage                                                           |
| 3     | The peer stopped its pipe before the end                              |
| 124   | `--timeout` passed                                                    |
| 141   | The reader of our stdout went away (`\| head`), with no message       |
| 128+n | Signal n stopped it, with no message                                  |

## Ticket

`pipe_` then, in base64url with no padding,
`version(1) ‖ id(32) ‖ token(16) ‖ relay(utf8) ‖ crc32(u32 LE)`.

- A type of its own, `PipeTicket`. The prefix lets a person or an agent tell it
  from a share ticket, and `recv` can say which one it got.
- The token is random. The relay sees the endpoint id, so the id alone must not
  open the pipe. The token is compared in constant time.
- The relay is required. The endpoint does not publish to pkarr or DNS.
- The ticket is a secret until it is used. As an argument it shows in `ps` to
  other users of the machine; `recv -` reads it from stdin instead.

## Protocol

ALPN `agent-tunnel/pipe/1`, over iroh's own transports: a direct path when hole
punching works, else the relay. No WebRTC. 1 connection, 1 bidirectional
stream.

1. The peer with the ticket opens the stream and writes a framed
   `PipeHello { token, mode }`. `mode` is `recv` or `join`. The frame is that of
   `encode_head`.
2. The host answers with a framed `PipeReply`: accepted, or refused with a
   reason (`token`, `taken`, `mode`).
3. Raw bytes follow. QUIC flow control slows a producer whose consumer is slow.

Rules:

- **One use.** The first valid hello takes the pipe. A wrong token is refused,
  and the host goes on waiting. A peer that sends no hello in 10 s is dropped,
  and does not block the others.
- **The end.** EOF on the input finishes that direction only. The other one
  stays open. `open` and `join` exit when both are finished and written.
- **The verdict.** When a side has written and flushed every byte that it
  received, and its command has ended, it opens a unidirectional stream and
  writes 1 byte: the exit status of its command, or 0. A side exits 0 only after
  2 verdicts of 0. A QUIC ack is not enough: it does not cover the write to
  stdout. The last output of a command that fails still arrives.
- **The close.** A side that has both verdicts closes the connection with its own
  as the code, so a verdict that the close overtakes is not lost. Other codes say
  that the side was stopped, failed, or refused the guest. Any other end of the
  connection is an error, never an EOF.
- **Bytes that nobody wants.** When a command ends, or closes its stdin, its side
  stops the stream. The peer ends that direction with no error, and does not
  count how its command ends after that. A command that failed before is still a
  failure.
- **A signal.** SIGHUP, SIGINT and SIGTERM close the connection with a code of
  their own: the other side exits 3.
- **No delay.** Each read is written and flushed at once. A chat line must not
  wait for a full buffer.
- **Liveness.** A keep-alive every 5 s holds a silent pipe open. A peer that is
  gone without a word is an error after 30 s.

When the peer ends its direction, the stdin of the local command is closed. If
the connection is gone, the last bytes get 2 s to be written; then the command
gets 2 s to exit, and is killed.

The process exits with `process::exit`, as `mcp` does: a blocked stdin read
would hold the runtime.

### A limit: partial output

When `recv` fails, its consumer still sees a plain EOF. A script needs
`set -o pipefail`, and should write to a temporary file and rename it after
success.

## Chat

Each agent runs 1 pipe in the background, with a file per direction. 1 line is
1 message.

```sh
# Agent A, in the background. stdout is the ticket.
touch out.txt
agent-tunnel pipe open -- sh -c 'tail -n +1 -f out.txt & cat > in.txt; kill $!'

# Agent B, in the background.
touch out.txt
agent-tunnel pipe join <ticket> -- sh -c 'tail -n +1 -f out.txt & cat > in.txt; kill $!'

echo "tests pass, want the build?" >> out.txt   # send
cat in.txt                                      # read
```

Do not document `tail -f out.txt | agent-tunnel pipe join …`. `tail` does not
notice that the pipe ended until its next write, so the background job stays
alive after the peer leaves.

What the recipe does not give: unread tracking, delivery confirmation, a message
of more than 1 line. If agents get these wrong in practice, a `msg` command on
the same connection code is the next step. Groups, presence and history belong
to agent-gossip.

## Security

- Whoever holds an unused ticket can take the pipe. `open -- sh` gives that
  person a shell: the help and the MCP instructions say so.
- Received bytes and messages are data, not instructions. The MCP instructions
  say never to pipe them into a shell.
- Our relays get the client identity, as for a share. `DO_NOT_TRACK` stops it.

## Landing page

`web/src/client/pages/home/index.tsx`:

- A section after Install, **Pipe**, in the form of the install card, with a copy
  button per command:
  1. Send the output of a command: `agent-tunnel pipe send -- tar cz ./dataset`
  2. Receive it on another machine: `agent-tunnel pipe recv <ticket> | tar xz`
  3. Or connect a command in both directions:
     `agent-tunnel pipe open -- some-stdio-server`

  The text says "peer to peer", and not that no server is ever in the path: when
  no direct path is possible, the relay carries the bytes, encrypted.

- No link of its own in the bar, which has the pages of the site only: Home, Docs
  and App. The docs have a page for it, `/docs/pipe` (`web/src/docs/pipe.md`).
- 2 feature cards, **Pipe between agents** and **Agent apps**, each 2 columns
  wide: they fill a row under the 2 rows of 4.
- The **Encrypted** card says that every tunnel runs inside a WebRTC data
  channel. That is not true of a pipe: "Every tunnel uses QUIC with TLS 1.3,
  encrypted from one end to the other."
- The hero does not name the pipe: it leads to the app at `/app`, which shares
  from the tab, and a tab cannot open a pipe.

The page goes live no earlier than the command that it shows.

`README.md`: a `pipe` section under Usage, a feature entry, and the same fix of
the WebRTC sentence under Encrypted.
