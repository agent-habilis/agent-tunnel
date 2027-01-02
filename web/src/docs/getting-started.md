---
title: Getting started
description: Install agent-tunnel, share a folder, and open the link on another device. Or share from a browser tab, with no install.
---

# Getting started

From nothing to a page that is open on another device. To share
[from a browser tab](#from-a-browser-tab), there is nothing to install.

## Install

### With Homebrew

On macOS and Linux:

```sh
brew install agent-habilis/tap/agent-tunnel
```

On Linux, this and the prebuilt binary need glibc 2.39 or newer, as in Ubuntu
24.04 and Debian 13.

### With a prebuilt binary

Each [release](https://github.com/agent-habilis/agent-tunnel/releases/latest) has an
archive for 4 kinds of machine:

| Machine              | Target                      |
| -------------------- | --------------------------- |
| macOS, Apple silicon | `aarch64-apple-darwin`      |
| macOS, Intel         | `x86_64-apple-darwin`       |
| Linux, arm64         | `aarch64-unknown-linux-gnu` |
| Linux, x86_64        | `x86_64-unknown-linux-gnu`  |

Set the `target` of your machine:

```sh
target=aarch64-apple-darwin
```

Then download the newest release, check it, and put the program in
`~/.local/bin`:

```sh
url=https://github.com/agent-habilis/agent-tunnel/releases
tag=$(basename "$(curl -fsSLo /dev/null -w '%{url_effective}' "$url/latest")")
file=agent-tunnel-$tag-$target
curl -fLO "$url/download/$tag/$file.tar.gz"
curl -fLO "$url/download/$tag/$file.sha256"
mkdir -p ~/.local/bin
shasum -a 256 -c "$file.sha256" && tar xzf "$file.tar.gz" -C ~/.local/bin
```

If your Linux has no `shasum`, write `sha256sum` in place of `shasum -a 256`.
`~/.local/bin` must be in your `PATH`.

### With Cargo

Cargo builds it from the source and puts it in `~/.cargo/bin`. You need
[Rust](https://rustup.rs).

```sh
cargo install --git https://github.com/agent-habilis/agent-tunnel agent-tunnel
```

### From a clone

To change the code, or to run what is not released yet. You need Rust, with
[rustup](https://rustup.rs): the first build installs the version that the
repository asks for.

```sh
git clone https://github.com/agent-habilis/agent-tunnel
cd agent-tunnel
cargo task install
```

## From a terminal

<!-- steps -->

### Share a folder

Give the command a folder of static files. It prints a link, and runs until
ctrl-c.

```sh
agent-tunnel folder ./site
```

### Open the link

Open the link in any browser, on any machine. The address bar follows the pages
of the shared site, so a reload or a copied link opens the same page.

### Edit a file

Change a file in the folder and save it. The open pages reload.

### Stop the share

Press ctrl-c. The link stops working for everyone.

<!-- /steps -->

## From a browser tab

There is nothing to install.

<!-- steps -->

### Open the app

Open [the app](/app) of this site.

### Pick what to share

Press **Share folder** or **Share files**. The page becomes the dashboard of the
share, with its link and the browsers that are connected.

### Send the link

Open the link in another browser, or on another device.

<!-- /steps -->

> [!WARNING]
> Keep the tab open: it is the server of what it shares. You can move between
> Home, Docs and App in that tab, and the share stays on.

In Chrome and Edge, a shared folder is live: each request reads the file as it is
on the disk then. In other browsers it is a snapshot of the files at the time of
the pick.

**Share files** shares only the files that you picked, as a list. An HTML file's
links to files that you did not pick find nothing.

## Open a share that you got

Click the link. Or open [the app](/app) and put the link in the field under
**Join**.
