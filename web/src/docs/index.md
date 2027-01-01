---
title: What is agent-tunnel
description: Share a folder or a local server with any browser, and pipe bytes between 2 machines, peer to peer.
---

# What is agent-tunnel

agent-tunnel connects 2 machines directly, with no account and no upload. It
does 2 things:

- **It makes a link.** Whoever opens the link in a browser sees your folder, or
  your local server. They install nothing.
- **It makes a pipe.** A command on one machine writes into a command on another
  machine. Both have the `agent-tunnel` program.

The bytes are encrypted and go peer to peer. When no direct path is possible, a
relay carries them, still encrypted. This works on one machine, on a local network
and over the internet.

## Which command

| You want                                   | Use                      |
| ------------------------------------------ | ------------------------ |
| A person to open a folder in a browser     | `agent-tunnel folder`    |
| A person to open your local server         | `agent-tunnel port`      |
| A program on another machine to read bytes | `pipe send`, `pipe recv` |
| 2 programs or 2 agents to talk             | `pipe open`, `pipe join` |
| An agent app to share by itself            | `agent-tunnel mcp`       |
| To share with nothing installed            | [the app](/app)          |

## How long a share lives

A share or a pipe lives as long as the process or the browser tab that made it.
Stop it, and the link stops working. There is no copy on a server.

> [!WARNING]
> Anyone who has the link can open the share while it runs. Give it only to the
> people it is for, and never share a folder that holds secrets.

## Where to go next

[Getting started](/docs/getting-started) goes from the install to a page that is
open on another device. [Folder and port](/docs/folder-and-port) and
[Pipe](/docs/pipe) have the details of each command.
