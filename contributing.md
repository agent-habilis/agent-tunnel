# Contributing

Also see [e2e/README.md](e2e/README.md) for the end-to-end scenarios.

## Repo layout

- `crates/agent-tunnel-proto`: the wire protocol, the ticket, the relays.
- `crates/agent-tunnel`: the native provider: `folder` and `port`.
- `crates/agent-tunnel-wasm`: the browser client and the browser provider.
- `web/`: the web app. Its code is all in `web/src/`:
  - `client/`: the browser side: the entry points (`home-page.tsx`,
    `viewer-page.tsx`, `sw.ts`), `routes.tsx`, `pages/` (a screen each),
    `components/` (the parts they share), `utils/` (the libraries), on
    visage-dom and visage-router (see [visage](#visage)).
  - `server/`: the server: `dev.ts` (from the sources), `main.ts` (the
    compiled binary), `routes/`, `assets/`, `build.ts` and the server render
    of the pages (`render-pages.tsx`).
  - `static/`: the HTML, the CSS, the favicon and the icons.
  - `docs/`: the pages of `/docs`, in Markdown. The build renders them
    (`server/docs/`), so a browser gets HTML. A new page also needs its name
    in the list there.

  Beside `src/`: `vendor/` (visage's CSS, vendored) and `cloudflare/` (the
  zone's rules). A module with tests is a folder: `<name>/index.ts` beside
  `<name>/index.test.ts`, as in visage.

- `scripts/`: setup, the wasm build, the type check of every project, and
  the fixture generator.
- `e2e/`: the end-to-end tests: real providers, the web app, headless Chrome.
- `tasks/`: the `cargo task` runner: the CI gate and the dev tasks.
- `fixtures/`: the sample site and the shared case tables.
- `docs/`: `manual.txt`, which `agent-tunnel man` prints (a test fails if a
  command or a flag is not in it), and the design of `pipe`.
- `.changeset/`: the change files of the next release (see Releasing).

## Markdown files

The web app shows a `.md` or `.markdown` file rendered. The code:

- `client/markdown/`: the renderer and its stylesheet. The viewer imports it
  to draw over a page, and a file's own page runs it. It is a bundle of its
  own, served under `/_agent-tunnel/`: the entry and the parser under stable
  names, the rest under hashed ones. The service worker leaves exactly those files alone.
- The parser runs in a worker of its own, 1 for each file, ended after 5 s or
  when the file is left: some inputs take it minutes. It also refuses, before
  and after it parses, what is too heavy (`utils/markdown/too-heavy`). Raise
  `PARSER_VERSION` at any change of what it answers.
- `client/utils/markdown/`: 1 module per step: the parser, the sanitizer, then
  the passes over the sanitized nodes.

Rules for a change there:

- The sanitizer's allow list is the only door for the file's HTML. No pass
  sets `innerHTML`, and a pass that writes an address checks its scheme.
- Maths is parsed in the worker (`utils/markdown/maths/syntax.ts`) into
  `code` elements, and drawn on the page by KaTeX (`client/markdown/maths.ts`),
  whose fonts we serve. The limits are in `utils/markdown/maths`.
- A diagram is drawn by Mermaid on the page's thread and shown as an image
  (`client/markdown/diagrams.ts`). The settings a file may not change are in
  `parts/diagrams.ts`; the limits are in `utils/markdown/diagram`. A new
  Mermaid version may bring a layout with no limit: time it before.
- happy-dom tests the passes. The sanitizer counts only in a real browser:
  the `folder-markdown` scenarios.
- A new feature goes in `utils/markdown/features`, with an example in
  `fixtures/site/markdown/`: a test fails without one.

## Run from source

Prerequisites:

- [rustup](https://rustup.rs). The pinned nightly in `rust-toolchain.toml`
  installs at the first build.
- [Bun](https://bun.sh) 1.5 or newer: `packageManager` in `package.json` pins it. Its own
  tools are the only TypeScript tools: `bun check`, `bun lint`, `bun fmt` and `bun test`.
- On macOS: `brew install llvm`. Apple clang cannot compile C to wasm.
- SSH access to GitHub with a key that can read
  [agent-habilis/visage](https://github.com/agent-habilis/visage), a private
  repo (see [visage](#visage)).

Build the app and start the web server:

```sh
bun install                 # the workspace: visage over SSH, and Bun's type declarations
cargo task web-wasm         # the pinned wasm-bindgen into .tools/, then the build
bun web/src/server/dev.ts   # http://localhost:3000/
```

### visage

The pages use visage-dom and visage-router, from
[visage](https://github.com/agent-habilis/visage). `web/package.json` pins
the visage repo to a full commit sha, over SSH:
`git+ssh://git@github.com/agent-habilis/visage.git#<sha>`. `bun install`, at
the root, links the whole repo at `web/node_modules/visage/`, and
`web/tsconfig.json` maps `visage-dom`, `visage-dom/*` and `visage-router` to
its TypeScript source. Bun follows
these paths, so there is no build step.

To move to a new visage commit:

1. Put the full sha in `web/package.json`.
2. Run `bun install` at the root. It updates `bun.lock`.
3. Run `cargo task web`.

The web, e2e and dev tasks install the workspace only if `node_modules/` is
not there. After a change of the sha, run `bun install` yourself.

Do not use `using` or the visage resources (`interval`, `listen`, ...) in
`web/`: they need `DisposableStack`, which Safari has from 27.3 only.
Cleanup goes through `this.aborted` and `try`/`finally`. visage-router uses
`DisposableStack` itself, so the home page's script installs one where the
browser has none (`web/src/client/utils/disposable-stack/`). The viewer's
script has no router and does not.

The visage repo is private, so each install needs a key that can read it:

- **CI**: the `VISAGE_DEPLOY_KEY` repository secret holds the private half
  of a read-only deploy key of agent-habilis/visage. Only the step that
  installs `web/` loads it, into an ssh-agent that ends with the step. The
  clone checks the pinned host key of github.com. A pull request from a fork
  gets no secret, so its run stops with an error that says so.
- **Docker**: `docker build --ssh default` gives the build your SSH agent.
  Only the `deps` stage of the Dockerfile uses it, and the image gets
  `node_modules/visage` with no key in it.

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
docker build --ssh default -t agent-tunnel-web .   # see visage, above
docker run --rm -p 3000:3000 agent-tunnel-web
```

It holds 1 file, on a distroless glibc base: the server compiled by
`bun compile`. `web/src/server/build.ts` builds every file the server sends ahead of
time (the bundles, the rendered pages, their br and gzip bytes, the wasm and
the sample site) into `web/dist/`, and the compile embeds that folder. The
compiled entry, `web/src/server/main.ts`, only reads and serves it.
Its `/.well-known/version.json` says which release and commit serve. The version is
that of the last release, so an image from a later commit has the same one: the
commit names the build.

The same, outside Docker:

```sh
cd web && bun run binary    # web/agent-tunnel-web, for this machine
```

### The edge

The app is resolved in the browser, so Cloudflare serves it from its cache
and the origin is hit once per deploy. The zone's rules are code, in
`web/cloudflare/zone.ts`:

- every shell path, `/share/<hash>/<path>`, is rewritten to `/share/` before
  the cache, so 1 copy answers every hash;
- the cache keeps what the origin marks with `s-maxage` (pages, scripts,
  styles), and never redirects, 404s or a frame's navigation.

```sh
bun scripts/cloudflare.ts plan    # which phases differ from zone.ts; reads only
bun scripts/cloudflare.ts apply   # validate, then replace the phases that differ
bun scripts/cloudflare.ts purge   # after a deploy, once the new container serves
```

A deploy that skips the purge keeps the old build at the edge.

## Tests

`cargo task` runs every layer. `cargo task --help` lists the tasks.

```sh
cargo task ci       # the gate: what CI runs
cargo task e2e      # end to end, see e2e/README.md
```

The gate, in order:

| Step            | Task                         | What it checks                                                                                                |
| --------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Names           | `cargo task naming`          | snake_case inside a crate, kebab-case elsewhere                                                               |
| Script language | `cargo task script-language` | every script is TypeScript: no shell, Python or JavaScript                                                    |
| Style           | `cargo task style`           | the style rules that no lint checks (`scripts/`), with counted exceptions in each `.allow` file               |
| Format          | `cargo task fmt`             | rustfmt, both workspaces                                                                                      |
| Lints           | `cargo task lint`            | clippy with `-D warnings`, native and wasm32; the browser client's copy of the lint tables matches the root's |
| Tests           | `cargo task test`            | the Rust unit and integration tests                                                                           |
| Docs            | `cargo task doc`             | rustdoc with `-D warnings`: no broken link                                                                    |
| Advisories      | `cargo task audit`           | RustSec, both lockfiles (`deny.toml`)                                                                         |
| Web             | `cargo task web`             | `bun check` on each project, `bun lint`, `bun fmt --check`, and `bun test` for `web/`                         |

[AGENTS.md](AGENTS.md#fast-feedback-loop) has the faster checks for an edit,
such as `cargo task ci --changed`. Run the whole gate before you push.

If a target folder is larger than 20 GiB, `cargo task test` and
`cargo task ci` first remove from it the crates of this repository. The
dependencies stay. They measure the folders at most 1 time in 30 minutes.

`cargo task warm <new worktree>` gives a new worktree the dependencies that
this one built. It copies the target folders (a clone on APFS and Btrfs, so it
takes no space) and removes the crates of this repository from the copies:
Cargo trusts the age of a file, and would take a copied build of one of them
for a build of the new sources.
Run no other `cargo` command in this checkout during the copy: it takes no
lock. The new checkout must have no `target/` folder yet. A run that stops can leave
a `target.tmp/` folder: delete it, then run the command again. The command is
tested with a real Cargo on macOS only. On Linux it copies with
`cp --reflink=auto`, and only the tests with a stand-in for Cargo cover it.
The command stops before the copy if the 2 checkouts share a target folder, if
a target folder holds a link to a folder, or if a `build-dir` puts the builds
of a checkout outside its target folder.

`cargo task coverage` reports test coverage with cargo-llvm-cov.

### Kani proofs

`cargo task kani` runs the [Kani](https://model-checking.github.io/kani/)
proofs of the pure cores: the head length of the wire, the byte range of a
`Range` header, the q-value of `Accept-Encoding`, and the date of a listing.
Each crate keeps them in a `proofs.rs` behind `#[cfg(kani)]`. They need CBMC,
so the gate leaves them out, and CI runs them in a job of their own. To run
them here:

```sh
cargo install --locked kani-verifier --version 0.68.0 && cargo kani setup
cargo task kani                                  # every proof
cargo task kani --harness any_time_gives_a_real_date
```

Kani passes a cover that no execution reaches, and a proof module that did
not compile in: the task fails both. A proof gets a `kani::cover!` for each
branch it means to reach, and stays under 30 s.

CI runs the gate in `.github/workflows/ci.yml`, and the e2e suite in
`.github/workflows/e2e.yml`. The e2e tests need Google Chrome and the
internet.

## Releasing

A release is declared by a change file and cut by merging a PR. `knope`
(`knope.toml`) does the versioning. Nothing publishes to crates.io.

1. In the feature PR, add a change file with `knope document-change`, or
   write `.changeset/<summary>.md` by hand:
   ```md
   ---
   default: patch
   ---

   # Share a single file
   ```
   The key is `default`, not the package name: a named package makes knope
   tag `agent-tunnel/v<version>`, which the `v*` release trigger never sees.
   Commit messages do not count (`[changes] ignore_conventional_commits`).
   While the version is `0.x`, knope shifts the levels down one, as Cargo's
   semver does: `major` gives `0.2.0`, and `minor` and `patch` both give
   `0.1.1`.
2. Merge the feature PR. Nothing else needs a human. On each push to `main`
   with change files, `.github/workflows/auto-release.yml` runs
   `knope release`: it commits the version bump (the workspace `Cargo.toml`,
   `Cargo.lock`, `CHANGELOG.md`, change files deleted) as "chore: release
   <version>", pushes it straight to `main`, and creates the GitHub Release
   and its `v<version>` tag. The push uses the release GitHub App (secrets
   `RELEASE_APP_ID` and `RELEASE_APP_PRIVATE_KEY`), which is a bypass actor
   on the "Protect main" ruleset. CI does not gate the bump commit.
3. `auto-release.yml` then calls `.github/workflows/release.yml` through
   `workflow_call`: the tag comes from `GITHUB_TOKEN`, which does not fire
   `release.yml`'s `push: tags`. `release.yml` builds `agent-tunnel` for
   Linux (x86_64, arm64) and macOS (arm64, x86_64), and uploads each archive
   and its `.sha256` to the release. Then it pushes the formula bump (the
   version and the 4 checksums) to `agent-habilis/homebrew-tap`, again
   through the App. The formula lives only in the tap; edit it there.

   The formula job needs every build. If one fails or is cancelled (a
   hosted macOS runner is sometimes never acquired, and the job is cancelled
   after 15 minutes), the job is skipped: the release is out, but the tap
   stays on the version before it, and the run looks almost green. Open the
   run and use **Re-run failed jobs**: the upload overwrites its assets and
   the formula commit is idempotent. The job fails, rather than push a
   half-updated formula, if a checksum is missing or does not land, and it
   leaves the formula alone when it already holds a newer version.

A push to `main` with no change files and no tag for the version in
`Cargo.toml` runs `knope publish` (the `Release` step only). That cuts the
first release, and recovers a run that pushed the bump but failed before the
tag. The push of the bump starts that run. To retry by hand, start
`auto-release.yml` with **Run workflow**.

If a second merge lands during a run, the push to `main` fails and the next
push to `main` releases the change files that are still there.

Pushing a `v*` tag by hand still runs `release.yml` directly, as a fallback.
