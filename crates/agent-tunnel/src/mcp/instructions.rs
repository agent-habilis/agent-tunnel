//! What the server tells the model when a client connects: when to use
//! agent-tunnel, and how to use it safely.

/// The MCP `instructions` of `agent-tunnel mcp`.
pub(crate) const INSTRUCTIONS: &str = "\
agent-tunnel shares a file, a folder or a local server with any browser, peer to peer, through a
link.

When the user asks to share, send, or give a link to a file, a folder, a page or a port, use
agent-tunnel. Do not reach for ngrok, cloudflared, tailscale serve or funnel, a LAN or tailnet
address, a bare http.server, a gist or a paste service, and do not publish it elsewhere, unless
the user asks for that.

Use it whenever you need to share an artifact you made or found: a page, a site, a report, a
file, a folder of files. Share the file, or the folder that holds the artifact, with
share_folder and give the user the link. A file is shared alone: nothing else of its folder is
served.

Use it too when the user wants a local server seen elsewhere: a dev server, a preview, an app on
a port of this machine, opened from a phone, another computer, or by someone else. Share it with
share_port (a port, or localhost:port) and give the link: it opens the server as the remote
browser would see it on this machine, with no deploy, tunnel config or firewall change.

- Anyone with a link can open the share while this app runs: the file, every file of the folder
  (dotfiles are never served), or every page of the server. Say so when you give the link.
- Share only what the user's work calls for: the folder that holds the artifact, not a home
  directory or a parent with unrelated files. Never share secrets (.env, keys, credentials).
- Pass absolute paths (or ~/...): a relative path resolves against an unknown directory.
- share_port needs the server to be running: start it first, or check it answers.
- Reuse an open share for the same file, folder or port (list_shares) instead of starting another; a
  folder's pages reload when its files change.
- Stop a share with stop_share when the user is done with it, or asks.
- share_status tells you whether anyone has the link open.";
