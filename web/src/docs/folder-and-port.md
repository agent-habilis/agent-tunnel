---
title: Folder and port
description: The 2 commands that make a link, their options, live reload, and what a shared server can and can not do.
---

# Folder and port

Both commands print a link, and run until ctrl-c. `folder` serves files from the
disk. `port` sends each request to a server that already runs.

## Share a folder

```sh
agent-tunnel folder ./site
```

- A folder with no `index.html` gets a list of its files.
- Code and config files, such as `main.rs`, `config.toml` and `Makefile`, open as
  text.
- Audio and video can seek: a request for a range of bytes gets that range.
- A file or a folder whose name starts with a dot, such as `.env` or `.git/`, is
  never served, not even by its direct address. `.well-known` is the only
  exception.

## Live reload

An edit on the disk reloads the open pages. An edit of a CSS file swaps the
styles in place, with no reload. To turn this off:

```sh
agent-tunnel folder --no-watch ./site
```

## Share a port

```sh
agent-tunnel port 3000
```

The target is written as in `docker run -p`. The host defaults to `localhost`.

| Target           | The server                       |
| ---------------- | -------------------------------- |
| `3000`           | Port 3000 of this machine        |
| `127.0.0.1:3000` | The same, by address             |
| `box.lan:8080`   | A server on another machine      |
| `[::1]:3000`     | This machine, by an IPv6 address |

> [!WARNING]
> `port` forwards every path, also `/.env`. Your server decides what it returns.

## What a shared server can do

The shared site runs in a frame, and a service worker answers its requests over
the tunnel. This works:

- Pages, forms, and calls to an API of the same server.
- Addresses from the root of the site, such as `/api/users`, and a redirect to
  `http://localhost:3000/next`.
- A login with a token in a header.

This does not work:

- **Cookies.** A service worker can not set or send them, so a login with a
  cookie fails.
- **WebSockets.** The hot reload of a dev server, such as Vite or Next, does not
  connect. The page itself loads.
- **The `Referer` header.** The server does not get it.
- **Request bodies over 256 MiB.** A body is held in full before it goes out.

## Options

`folder` and `port` both take these:

| Option            | What it does                                                         |
| ----------------- | -------------------------------------------------------------------- |
| `--relay <url>`   | The relay to meet browsers on. Default: the list of our relays       |
| `--web-url <url>` | The web app that opens the link. Default: `https://agent-tunnel.net` |
| `--host-ice`      | Gather local network addresses only, for a machine with no internet  |

Only `folder` takes `--no-watch`. `agent-tunnel man` prints the whole manual.
