# agent-tunnel

`agent-tunnel` shares a folder or a local port with browsers, peer to peer.
See [README.md](README.md) for the commands of the product, and
[contributing.md](contributing.md) for the setup and the repo layout.

- `crates/agent-tunnel-proto`: the wire protocol, the ticket, the relays.
- `crates/agent-tunnel`: the native provider.
- `crates/agent-tunnel-wasm`: the browser client, a workspace of its own.
- `tasks/`: the `cargo task` runner: the CI gate and the dev tasks.

## Fast feedback loop

After each edit, run the smallest check that can fail. Run the full gate
1 time, before the push.

From fast to slow, with the time after 1 edit and a warm build:

1. 1 named test:
   - `cargo test -p agent-tunnel --lib a_missing_file_is_404`, about 1 s.
   - `cargo test -p agent-tunnel --test pipe a_peer_drives_a_command`, about
     3 s.
   - `cargo test -p agent-tunnel-proto request_head_round_trips`, about 1 s.
     The first run after another command can take about 14 s.
2. The lint: `cargo task lint`, about 2 s after an edit in `agent-tunnel`.
3. 1 crate: `cargo test -p agent-tunnel`, about 19 s after an edit in it.
4. The steps that the diff against `origin/main` can change:
   `cargo task ci --changed`, about 24 s after an edit in `agent-tunnel` and
   about 31 s after an edit in `agent-tunnel-proto`.
5. The full gate: `cargo task ci`, about 45 s after an edit in `agent-tunnel`.

What the fast steps do not check:

- Steps 1 and 3 run no clippy, no format check and no other crate. Step 2
  runs no test.
- No step here runs the end-to-end tests ([e2e/README.md](e2e/README.md)),
  Kani or a Docker build.
- `--changed` skips the crates and the web app that the diff cannot reach, and
  the advisory check after a source edit. Only Rust sources of `crates/`, the
  code and images of `web/` and `e2e/`, and Markdown at the root, in `docs/`
  and in `.changeset/` select part of the gate. Each other path selects the
  full gate. `--changed` stops if a source names a source of another part in a
  string (`tasks/src/guard.rs`).

A new worktree has no build. Before its first build, run `cargo task warm
<new worktree>` in a worktree that has one: it copies the dependencies, not the
crates of this repository. Do not copy a `target/` folder by hand: a test can
then pass with the program of another tree. Before the first `cargo task e2e`
in a new worktree, run `bun scripts/setup.ts` in it.

What makes the next build slow: `cargo clean`, a new target folder, other
`RUSTFLAGS`, or another profile such as `--release`.

A direct `cargo` or `bun` command takes no lock, so the cleanup that a second
`cargo task` runs can remove files under it.

If a result is red, run only the red test again, by its name, with step 1.

The integration tests are in `crates/agent-tunnel/tests/` (`pipe`, `serve`,
`port`, `reload`). Run them with step 1 when you change the pipe, the server,
the port or the reload code.
