//! The MCP tools of `agent-tunnel mcp`: share a folder or a port, list the
//! shares, read 1, stop 1.

use std::sync::Arc;

use agent_tunnel::target::Target;
use rmcp::handler::server::router::tool::ToolRouter;
use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::{CallToolResult, ContentBlock, Implementation, ServerCapabilities, ServerConfig};
use rmcp::{ErrorData, ServerHandler, tool, tool_handler, tool_router};
use serde::Serialize;

use super::folder_guard::{home, shareable};
use super::instructions::INSTRUCTIONS;
use super::share_folder_args::ShareFolderArgs;
use super::share_port_args::SharePortArgs;
use super::share_ref::ShareRef;
use super::shareable::Shareable;
use super::shares::{ShareView, Shares};

/// The server: its open shares, which tool calls running at once share.
#[derive(Clone)]
pub(crate) struct TunnelServer {
    pub(crate) shares: Arc<Shares>,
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

/// A tool's result, or the refusal the model reads.
fn answer<T: Serialize>(result: anyhow::Result<T>) -> Result<CallToolResult, ErrorData> {
    match result {
        Ok(value) => json(&value),
        Err(error) => Ok(refused(format!("{error:#}"))),
    }
}

#[tool_router]
impl TunnelServer {
    /// A server whose links open on `web_url`; a port share reaches past
    /// this machine only with `any_host`.
    pub(crate) fn new(web_url: &str, any_host: bool) -> Self {
        Self {
            shares: Arc::new(Shares::new(web_url, any_host)),
            tool_router: Self::tool_router(),
        }
    }

    #[tool(
        description = "Share a folder that holds an artifact (a built site, a report, a page, an export), or 1 file, so a browser can open it: on another device, or by another person. Use it when the user asks to share, send or link a local file or folder to open in a browser elsewhere, unless they name another place for it. Anyone with the returned link can read every file in the folder, except dotfiles, while this app runs; for a file, that file alone, so share a page that loads other files of its folder (CSS, images, scripts) by its folder. path is absolute or starts with ~. Returns {id, link, ...}: give the user the link; for 1 Markdown, text, JSON, CSV, HTML or image file, with its percent-encoded name added, so it opens straight. Pages reload when the files change, unless watch is false. A folder or file already shared returns its open share. relay false: the link may not open from elsewhere; stop the share and start it again.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = true,
            open_world_hint = true
        )
    )]
    async fn share_folder(
        &self,
        Parameters(args): Parameters<ShareFolderArgs>,
    ) -> Result<CallToolResult, ErrorData> {
        let watch = args.watch.unwrap_or(true);
        match home().and_then(|home| shareable(&args.path, &home)) {
            Ok(Shareable::Folder(folder)) => answer(self.shares.folder(&folder, watch).await),
            Ok(Shareable::File(file)) => answer(self.shares.file(&file, watch).await),
            Err(error) => Ok(refused(format!("{error:#}"))),
        }
    }

    #[tool(
        description = "Share a server running on this machine (a dev server, a preview, an app on a port) so another device or person can open it in a browser, as this machine sees it. Use it whenever the user asks for a link to a local server, instead of a tunnel service or a LAN address. Anyone with the returned link can use the server while this app runs. target is a port or localhost:port. Returns {id, link, answers, ...}: give the user the link. answers is false when nothing listens there yet: start the server, and the link works. A target already shared returns its open share. relay false: the link may not open from elsewhere; stop the share and start it again.",
        annotations(
            read_only_hint = false,
            destructive_hint = false,
            idempotent_hint = true,
            open_world_hint = true
        )
    )]
    async fn share_port(
        &self,
        Parameters(args): Parameters<SharePortArgs>,
    ) -> Result<CallToolResult, ErrorData> {
        let target: Target = match args.target.parse() {
            Ok(target) => target,
            Err(reason) => return Ok(refused(format!("not a port or host:port: {reason}"))),
        };
        answer(
            self.shares
                .port(target)
                .await
                .map(|(share, answers)| PortShared { share, answers }),
        )
    }

    #[tool(
        description = "List the shares this server holds open: each {id, kind, what, link, relay, browsers, uptime_seconds}. Check it before sharing the same file, folder or port again.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn list_shares(&self) -> Result<CallToolResult, ErrorData> {
        json(&self.shares.list())
    }

    #[tool(
        description = "1 share by id: its link, and how many browsers have it open now (browsers), to tell whether someone opened the link.",
        annotations(read_only_hint = true, open_world_hint = false)
    )]
    async fn share_status(
        &self,
        Parameters(args): Parameters<ShareRef>,
    ) -> Result<CallToolResult, ErrorData> {
        match self.shares.status(&args.id) {
            Some(view) => json(&view),
            None => Ok(refused(format!(
                "no open share {}: see list_shares",
                args.id
            ))),
        }
    }

    #[tool(
        description = "Stop a share by id: its link stops working for everyone. Stop a share when the user is done with it, or asks.",
        annotations(
            read_only_hint = false,
            destructive_hint = true,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn stop_share(
        &self,
        Parameters(args): Parameters<ShareRef>,
    ) -> Result<CallToolResult, ErrorData> {
        match self.shares.stop(&args.id).await {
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

#[cfg(test)]
mod tests {
    use super::{INSTRUCTIONS, TunnelServer};

    /// Claude Code cuts the instructions of a server, and the description of each tool, after 4096
    /// UTF-16 code units, each text by itself. Seen with 2.1.355. The descriptions of parameters
    /// arrive whole, so this does not count them. The reserve under 4096 is for the next rules.
    const INSTRUCTIONS_MAX: usize = 3500;
    const DESCRIPTION_MAX: usize = 4096;

    fn utf16_len(text: &str) -> usize {
        text.encode_utf16().count()
    }

    #[test]
    fn the_instructions_and_the_descriptions_arrive_whole() {
        let length = utf16_len(INSTRUCTIONS);
        assert!(
            length <= INSTRUCTIONS_MAX,
            "the instructions have {length} of {INSTRUCTIONS_MAX} UTF-16 units. A harness cuts what \
             is past its limit, and no agent learns those rules: move a rule to the description of \
             its tool"
        );
        let tools = TunnelServer::tool_router().list_all();
        assert!(!tools.is_empty(), "the router has no tools");
        for tool in tools {
            let described = utf16_len(tool.description.as_deref().unwrap_or_default());
            assert!(
                described <= DESCRIPTION_MAX,
                "the description of {} has {described} of {DESCRIPTION_MAX} UTF-16 units, and a \
                 harness cuts what is past that",
                tool.name
            );
        }
    }
}
