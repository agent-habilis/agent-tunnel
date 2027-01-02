---
title: Agent apps
description: Add the MCP server of agent-tunnel to Claude Code, Claude Desktop, Cursor, opencode or Codex, and the tools that the agent gets.
---

# Agent apps

`agent-tunnel mcp` is an MCP server on stdio. With it, an agent shares what it
made, and gives you the link.

## Set up your app

First [install the binary](/docs/getting-started). Then add it to the app with its
full path. `which agent-tunnel` prints the path: use it in place of
`/path/to/agent-tunnel`.

### Claude Code

```sh
claude mcp add --scope user agent-tunnel -- "$(which agent-tunnel)" mcp
```

### Claude Desktop, Cursor and most other apps

Claude Desktop reads
`~/Library/Application Support/Claude/claude_desktop_config.json`: restart it after
the change. Cursor reads `~/.cursor/mcp.json`.

```json
{
  "mcpServers": {
    "agent-tunnel": {
      "command": "/path/to/agent-tunnel",
      "args": ["mcp"]
    }
  }
}
```

### opencode

In `~/.config/opencode/opencode.json`:

```json
{
  "mcp": {
    "agent-tunnel": {
      "type": "local",
      "command": ["/path/to/agent-tunnel", "mcp"]
    }
  }
}
```

### Codex

In `~/.codex/config.toml`:

```toml
[mcp_servers.agent-tunnel]
command = "/path/to/agent-tunnel"
args = ["mcp"]
```

## The tools

| Tool           | What it does                                                                          |
| -------------- | ------------------------------------------------------------------------------------- |
| `share_folder` | Shares a folder or 1 file, and returns the link. `watch: false` turns off live reload |
| `share_port`   | Shares a local server, and returns the link                                           |
| `list_shares`  | Lists the open shares                                                                 |
| `share_status` | Says how many browsers have a share open now                                          |
| `stop_share`   | Stops a share. Its link stops working for everyone                                    |

A share stays on while the app runs the server, and stops with it. There is no
tool for a pipe: the agent runs [`agent-tunnel pipe`](/docs/pipe) in a shell.

A file is shared alone: nothing else in its folder is served or listed. Its link
opens a list of that file. For a file that the viewer shows, such as Markdown,
text, HTML or an image, the agent adds the name to the link, so it opens straight.

## What an agent can not share

- `share_folder` refuses the whole disk, your home folder and the folders above
  it, hidden folders such as `~/.ssh`, `~/Library`, and the folders of the system.
  It also refuses `~/Desktop`, `~/Documents` and `~/Downloads` themselves. A folder
  inside them is fine.
- A hidden file, or a file in a hidden folder, `~/Library` or a folder of the
  system, is refused too.
- `share_port` reaches servers on this machine only. To let it reach other
  machines on your network, start the server with `agent-tunnel mcp --any-host`.
- Files whose names start with a dot are never served from a folder.
