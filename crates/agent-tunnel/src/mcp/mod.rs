//! `agent-tunnel mcp`: a Model Context Protocol server on stdio, for agent
//! apps (Claude Desktop, Claude Code, Codex, Cursor, opencode) to share a
//! file, a folder or a port and get its link.
//!
//! stdout is the MCP channel, and the provider prints status lines: the
//! channel moves to a copy of stdout, and fd 1 points at `/dev/null`, so a
//! stray line never lands in the protocol, and never blocks on a pipe the
//! app does not read.

mod folder_guard;
mod instructions;
mod share_folder_args;
mod share_port_args;
mod share_ref;
mod shareable;
mod shares;
mod tunnel_server;

use std::io;

use anyhow::Result;

use self::tunnel_server::TunnelServer;

/// Serve MCP on stdio until the client closes it, then stop every share.
pub(crate) async fn run(web_url: &str, any_host: bool) -> Result<()> {
    use rmcp::ServiceExt as _;
    let channel = rustix::io::dup(io::stdout())?;
    rustix::stdio::dup2_stdout(std::fs::File::create("/dev/null")?)?;
    let writer = tokio::fs::File::from_std(std::fs::File::from(channel));
    let server = TunnelServer::new(web_url, any_host);
    let shares = std::sync::Arc::clone(&server.shares);
    let running = server.serve((tokio::io::stdin(), writer)).await?;
    // Stop the shares even when the service ended in an error.
    let ended = running.waiting().await;
    shares.stop_all().await;
    ended?;
    Ok(())
}
