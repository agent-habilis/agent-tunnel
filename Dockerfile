# syntax=docker/dockerfile:1

# The web app: the home page, the shell, the service worker, the wasm client,
# and the sample site. Providers and viewers meet peer to peer: this server
# never sees a byte of a shared folder.
#
#   docker build --ssh default -t agent-tunnel-web .
#   docker run --rm -p 3000:3000 agent-tunnel-web
#
# The image holds 1 file: the server compiled by `bun compile`, with every
# file it sends built ahead of time and embedded (web/src/server/build.ts, web/src/server/main.ts).

# The same as `packageManager` in package.json.
ARG BUN_VERSION=1.5.0

FROM oven/bun:${BUN_VERSION}-slim AS bun

# A wasm binary is the same on every platform: build it on the build host,
# also when the image is for another platform.
FROM --platform=$BUILDPLATFORM rust:1-bookworm AS wasm
# `ring` has C code, and only clang compiles C to wasm.
RUN apt-get update \
    && apt-get install -y --no-install-recommends clang llvm \
    && rm -rf /var/lib/apt/lists/*
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /src
COPY rust-toolchain.toml ./
RUN rustup toolchain install
COPY scripts/tools.ts scripts/setup.ts scripts/
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/usr/local/cargo/git \
    bun scripts/setup.ts
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY scripts/build-wasm.ts scripts/wasm-inputs.ts scripts/
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/usr/local/cargo/git \
    --mount=type=cache,target=/src/crates/agent-tunnel-wasm/target \
    bun scripts/build-wasm.ts

# The server, compiled ahead of time for the platform of the image, so it
# builds on that platform: `bun compile` makes machine code for its own.
FROM bun AS server
WORKDIR /src
# git and ssh for visage, the view library of web/: a private repo on GitHub.
RUN apt-get update \
    && apt-get install -y --no-install-recommends git openssh-client \
    && rm -rf /var/lib/apt/lists/*
# GitHub's published host key (https://api.github.com/meta): the clone
# checks the server against it.
RUN echo 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' \
    > /etc/ssh/ssh_known_hosts
# The workspace: visage, and Bun's type declarations, which the compile type
# checks with. The install reaches visage over SSH through the agent of the
# build (`docker build --ssh default`): this step sees the agent's socket only
# while it runs, and never the key. The image keeps neither: it holds the
# binary alone.
COPY package.json bun.lock ./
COPY web/package.json web/
COPY e2e/package.json e2e/
RUN --mount=type=ssh \
    GIT_SSH_COMMAND='ssh -o StrictHostKeyChecking=yes' \
    bun install --frozen-lockfile
COPY web ./web
# The stamp rule that the server build asks about the glue.
COPY scripts/wasm-inputs.ts scripts/
# The listing page's stylesheet, which the web listing shares with the native one.
COPY crates/agent-tunnel/src/listing.css ./crates/agent-tunnel/src/listing.css
COPY fixtures/site ./fixtures/site
COPY --from=wasm /src/crates/agent-tunnel-wasm/dist ./crates/agent-tunnel-wasm/dist
# What /.well-known/version.json says: the release of the workspace manifest,
# and the commit that scripts/web-image.ts passes. Late, so that a new commit
# rebuilds no layer above.
COPY Cargo.toml ./
ARG AGENT_TUNNEL_COMMIT
RUN bun web/src/server/build.ts web/dist
WORKDIR /src/web
RUN bun compile src/server/main.ts --asset dist --trim --outfile /agent-tunnel-web

# glibc and nothing else: the binary needs libc, libm and the loader, as any
# Bun executable does. No shell, no package manager, and not root.
FROM gcr.io/distroless/base-nossl-debian12:nonroot
COPY --from=server /agent-tunnel-web /agent-tunnel-web
ENV PORT=3000 NODE_ENV=production
EXPOSE 3000
ENTRYPOINT ["/agent-tunnel-web"]
