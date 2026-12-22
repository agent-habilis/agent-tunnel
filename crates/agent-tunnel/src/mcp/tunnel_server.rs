//! The MCP tools of `agent-tunnel mcp`: share a folder or a port, list the
//! shares, read 1, stop 1.

use std::path::PathBuf;
use std::sync::Arc;

use agent_tunnel::target::Target;
use rmcp::handler::server::router::tool::ToolRouter;
use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::{CallToolResult, ContentBlock, Implementation, ServerCapabilities, ServerConfig};
use rmcp::{ErrorData, ServerHandler, tool, tool_handler, tool_router};
use serde::Serialize;
use tokio::sync::Mutex;

use super::instructions::INSTRUCTIONS;
use super::share_folder_args::ShareFolderArgs;
use super::share_port_args::SharePortArgs;
use super::share_ref::ShareRef;
use super::shares::{ShareView, Shares};

/// The server: its open shares, behind 1 lock, as tool calls can come at once.
#[derive(Clone)]
pub(crate) struct TunnelServer {
    pub(crate) shares: Arc<Mutex<Shares>>,
    tool_router: ToolRouter<Self>,
}

/// A tool's answer as JSON text, which every client shows.
fn json(value: &impl Serialize) -> Result<CallToolResult, ErrorData> {
    let text = serde_json::to_string_pretty(value)
        .map_err(|error| ErrorData::internal_error(error.to_string(), None))?;
    Ok(CallToolResult::success(vec![ContentBlock::text(text)]))
}

#[derive(Serialize)]
/// What `share_port` answers: the share, and whether a server answers there.
struct PortShared {
    #[serde(flatten)]
    share: ShareView,
    /// Whether a server answers at the target now.
    answers: bool,
}

/// A tool call that could not be done: the model reads why, and can fix it.
fn refused(reason: String) -> CallToolResult {
    CallToolResult::error(vec![ContentBlock::text(reason)])
}

#[tool_router]
impl TunnelServer {
    /// A server whose links open on `web_url`.
    pub(crate) fn new(web_url: &str) -> Self {
        Self {
            shares: Arc::new(Mutex::new(Shares::new(web_url))),
            tool_router: Self::tool_router(),
        }
    }

    #[tool(
        description = "Share a folder of files you made or found (a built site, a report, a page, an export) so any browser can open it, on this machine, another device, or by another person. Returns {id, link, ...}: give the user the link. Pages reload when the files change, unless watch is false. A folder already shared returns its open share. Share the folder that holds the artifact, never a home folder or secrets."
    )]
    async fn share_folder(
        &self,
        Parameters(args): Parameters<ShareFolderArgs>,
    ) -> Result<CallToolResult, ErrorData> {
        let path = PathBuf::from(&args.path);
        let shared = self
            .shares
            .lock()
            .await
            .folder(&path, args.watch.unwrap_or(true))
            .await;
        match shared {
            Ok(view) => json(&view),
            Err(error) => Ok(refused(format!("{error:#}"))),
        }
    }

    #[tool(
        description = "Share a server running on this machine (a dev server, a preview, an app on a port) so another device or person can open it in a browser, as this machine would see it. target is a port or host:port. Returns {id, link, answers, ...}: give the user the link. answers is false when nothing listens there yet: start the server, then the link works. A target already shared returns its open share."
    )]
    async fn share_port(
        &self,
        Parameters(args): Parameters<SharePortArgs>,
    ) -> Result<CallToolResult, ErrorData> {
        let target: Target = match args.target.parse() {
            Ok(target) => target,
            Err(reason) => return Ok(refused(format!("not a port or host:port: {reason}"))),
        };
        match self.shares.lock().await.port(target).await {
            Ok((share, answers)) => json(&PortShared { share, answers }),
            Err(error) => Ok(refused(format!("{error:#}"))),
        }
    }

    #[tool(
        description = "List the shares this server holds open: each {id, kind, what, link, browsers, uptime_seconds}. Check it before sharing the same folder or port again."
    )]
    async fn list_shares(&self) -> Result<CallToolResult, ErrorData> {
        json(&self.shares.lock().await.list())
    }

    #[tool(
        description = "1 share by id: its link, and how many browsers have it open now (browsers), to tell whether someone opened the link."
    )]
    async fn share_status(
        &self,
        Parameters(args): Parameters<ShareRef>,
    ) -> Result<CallToolResult, ErrorData> {
        match self.shares.lock().await.status(&args.id) {
            Some(view) => json(&view),
            None => Ok(refused(format!(
                "no open share {}: see list_shares",
                args.id
            ))),
        }
    }

    #[tool(
        description = "Stop a share by id: its link stops working for everyone. Stop a share when the user is done with it, or asks."
    )]
    async fn stop_share(
        &self,
        Parameters(args): Parameters<ShareRef>,
    ) -> Result<CallToolResult, ErrorData> {
        match self.shares.lock().await.stop(&args.id).await {
            Ok(Some(view)) => json(&view),
            Ok(None) => Ok(refused(format!(
                "no open share {}: see list_shares",
                args.id
            ))),
            Err(error) => Ok(refused(format!("{error:#}"))),
        }
    }
}

#[tool_handler(router = self.tool_router)]
impl ServerHandler for TunnelServer {
    fn get_info(&self) -> ServerConfig {
        let capabilities = ServerCapabilities::builder().enable_tools().build();
        ServerConfig::new(capabilities)
            .with_server_info(Implementation::new(
                "agent-tunnel",
                env!("CARGO_PKG_VERSION"),
            ))
            .with_instructions(INSTRUCTIONS)
    }
}

impl std::fmt::Debug for TunnelServer {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("TunnelServer")
            .finish_non_exhaustive()
    }
}
