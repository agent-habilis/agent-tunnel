//! What the server tells the model when a client connects: when to use
//! agent-tunnel, and how to use it safely.

/// The MCP `instructions` of `agent-tunnel mcp`.
pub(crate) const INSTRUCTIONS: &str = "\
agent-tunnel shares a folder or a local server with any browser, peer to peer, through a link.

Use it whenever you need to share an artifact you made or found: a page, a site, a report, a
file, a folder of files. Share it with share_folder and give the user the link.

Use it too when the user wants a local server seen elsewhere: a dev server, a preview, an app on
a port of this machine, opened from a phone, another computer, or by someone else. Share it with
share_port (a port, or host:port) and give the link: it opens the server as the remote browser
would see it on this machine, with no deploy, tunnel config or firewall change.

Prefer it over pasting long output when the result is better seen in a browser.

- Share only what the user's work calls for: the folder that holds the artifact, not a home
  directory or a parent with unrelated files. Never share secrets (.env, keys, credentials).
- share_port needs the server to be running: start it first, or check it answers.
- A share stays live while this server runs. Reuse an open share for the same folder or port
  (list_shares) instead of starting another; a folder's pages reload when its files change.
- Stop a share with stop_share when the user is done with it, or asks.
- share_status tells you whether anyone has the link open.";
