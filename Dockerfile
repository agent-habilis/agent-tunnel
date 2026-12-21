# syntax=docker/dockerfile:1

# The web app: the home page, the shell, the service worker, the wasm client,
# and the sample site. Providers and viewers meet peer to peer: this server
# never sees a byte of a shared folder.
#
#   docker build --ssh default -t agent-tunnel-web .
#   docker run --rm -p 3000:3000 agent-tunnel-web

ARG BUN_VERSION=1.4.5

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
COPY scripts/build-wasm.ts scripts/
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/usr/local/cargo/git \
    --mount=type=cache,target=/src/crates/agent-tunnel-wasm/target \
    bun scripts/build-wasm.ts

# visage, the view library of web/, is a private repo on GitHub. The install
# reaches it over SSH through the agent of the build (`docker build --ssh
# default`): this stage sees the agent's socket only during the install, and
# never the key. The final image takes node_modules/visage alone.
FROM bun AS deps
RUN apt-get update \
    && apt-get install -y --no-install-recommends git openssh-client \
    && rm -rf /var/lib/apt/lists/*
# GitHub's published host key (https://api.github.com/meta): the clone
# checks the server against it.
RUN echo 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' \
    > /etc/ssh/ssh_known_hosts
WORKDIR /src/web
COPY web/package.json web/bun.lock ./
RUN --mount=type=ssh \
    GIT_SSH_COMMAND='ssh -o StrictHostKeyChecking=yes' \
    bun install --frozen-lockfile --production

FROM bun
WORKDIR /app
COPY web ./web
COPY --from=deps /src/web/node_modules/visage ./web/node_modules/visage
COPY fixtures/site ./fixtures/site
COPY --from=wasm /src/crates/agent-tunnel-wasm/dist ./crates/agent-tunnel-wasm/dist
USER bun
ENV PORT=3000
EXPOSE 3000
CMD ["bun", "web/server.ts"]
