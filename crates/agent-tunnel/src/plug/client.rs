//! The agent apps that `plug` registers `agent-tunnel mcp` in, and where each
//! keeps its MCP config, on macOS.

use std::path::{Path, PathBuf};
use std::process::Command;

use anyhow::{Context as _, Result, bail};

use super::mcp_entry::{Format, McpEntry, Presence, SERVER_NAME};

/// An agent app with MCP servers.
#[derive(Clone, Copy, Debug, PartialEq, Eq, clap::ValueEnum)]
pub(crate) enum Client {
    /// Claude Code: through its own CLI, `claude mcp add --scope user`.
    #[value(name = "claude-code")]
    ClaudeCode,
    /// Claude Desktop: `claude_desktop_config.json`.
    #[value(name = "claude-desktop")]
    ClaudeDesktop,
    /// Codex: `~/.codex/config.toml`.
    Codex,
    /// Cursor: `~/.cursor/mcp.json`.
    Cursor,
    /// opencode: `~/.config/opencode/opencode.json`.
    #[value(name = "opencode")]
    OpenCode,
}

/// Whether `agent-tunnel mcp` is registered in a client.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum ClientState {
    /// Registered, and it runs this binary.
    UpToDate,
    /// Registered, but for another binary path: `plug` again moves it.
    OutOfDate,
    /// The config cannot be read or parsed, so `plug` leaves it alone.
    Unreadable(PathBuf),
    /// The app is here, and the server is not registered.
    NotSetUp,
    /// The app is not on this machine.
    Absent,
}

const CLAUDE_DESKTOP_DIR: &str = "Library/Application Support/Claude";
const CLAUDE_DESKTOP_CONFIG: &str = "Library/Application Support/Claude/claude_desktop_config.json";

impl Client {
    /// Every client, in the roster's order.
    pub(crate) const ALL: [Self; 5] = [
        Self::ClaudeCode,
        Self::ClaudeDesktop,
        Self::Codex,
        Self::Cursor,
        Self::OpenCode,
    ];

    /// Its name in the roster and in `--agent`.
    pub(crate) fn label(self) -> &'static str {
        match self {
            Self::ClaudeCode => "claude-code",
            Self::ClaudeDesktop => "claude-desktop",
            Self::Codex => "codex",
            Self::Cursor => "cursor",
            Self::OpenCode => "opencode",
        }
    }

    /// The folder whose presence says the app is on this machine.
    fn home_dir(self, home: &Path) -> PathBuf {
        home.join(match self {
            Self::ClaudeCode => ".claude",
            Self::ClaudeDesktop => CLAUDE_DESKTOP_DIR,
            Self::Codex => ".codex",
            Self::Cursor => ".cursor",
            Self::OpenCode => ".config/opencode",
        })
    }

    /// Whether the app is on this machine.
    pub(crate) fn detected(self, home: &Path) -> bool {
        self.home_dir(home).is_dir() || (self == Self::ClaudeCode && on_path("claude"))
    }

    /// The config entry it reads.
    pub(crate) fn entry(self, home: &Path) -> McpEntry {
        let (file, format) = match self {
            // Claude Code keeps user-scope servers in its state file, which it
            // rewrites as it runs: read here, written through its CLI.
            Self::ClaudeCode => (".claude.json", Format::McpServers),
            Self::ClaudeDesktop => (CLAUDE_DESKTOP_CONFIG, Format::McpServers),
            Self::Codex => (".codex/config.toml", Format::CodexToml),
            Self::Cursor => (".cursor/mcp.json", Format::McpServers),
            Self::OpenCode => (".config/opencode/opencode.json", Format::OpenCode),
        };
        let path = match std::env::var_os("CLAUDE_CONFIG_DIR") {
            // Claude Code moves its state file into this folder when it is set.
            Some(dir) if self == Self::ClaudeCode && !dir.is_empty() => {
                PathBuf::from(dir).join(file)
            }
            _ => home.join(file),
        };
        McpEntry { path, format }
    }

    /// Its state, for the roster.
    pub(crate) fn state(self, home: &Path, bin: &str) -> ClientState {
        if !self.detected(home) {
            return ClientState::Absent;
        }
        // opencode's commented config: no edit could keep its comments.
        let jsonc = home.join(".config/opencode/opencode.jsonc");
        if self == Self::OpenCode && jsonc.is_file() {
            return ClientState::Unreadable(jsonc);
        }
        let entry = self.entry(home);
        match entry.presence(bin) {
            Ok(Presence::Matches) => ClientState::UpToDate,
            Ok(Presence::Differs) => ClientState::OutOfDate,
            Ok(Presence::Missing) => ClientState::NotSetUp,
            Err(_) => ClientState::Unreadable(entry.path),
        }
    }

    /// Register `bin mcp` in it.
    pub(crate) fn install(self, home: &Path, bin: &str) -> Result<()> {
        if self != Self::ClaudeCode {
            return self.entry(home).install(bin);
        }
        if !on_path("claude") {
            bail!("no `claude` on PATH to register with");
        }
        // `add` refuses a name that is taken: an old path goes first.
        let _ = claude(&["mcp", "remove", "--scope", "user", SERVER_NAME]);
        claude(&[
            "mcp",
            "add",
            "--scope",
            "user",
            SERVER_NAME,
            "--",
            bin,
            "mcp",
        ])
    }

    /// Remove it. Returns whether it was there.
    pub(crate) fn remove(self, home: &Path) -> Result<bool> {
        if self != Self::ClaudeCode {
            return self.entry(home).remove();
        }
        let registered = matches!(
            self.entry(home).presence(""),
            Ok(Presence::Differs | Presence::Matches)
        );
        if registered {
            claude(&["mcp", "remove", "--scope", "user", SERVER_NAME])?;
        }
        Ok(registered)
    }
}

/// Run `claude` with `args`, and fail with what it said.
fn claude(args: &[&str]) -> Result<()> {
    let output = Command::new("claude")
        .args(args)
        .output()
        .context("run claude")?;
    if !output.status.success() {
        bail!(
            "claude {}: {}",
            args.join(" "),
            String::from_utf8_lossy(&output.stderr).trim()
        );
    }
    Ok(())
}

/// Whether `program` is on PATH.
fn on_path(program: &str) -> bool {
    let Some(paths) = std::env::var_os("PATH") else {
        return false;
    };
    std::env::split_paths(&paths).any(|dir| dir.join(program).is_file())
}
