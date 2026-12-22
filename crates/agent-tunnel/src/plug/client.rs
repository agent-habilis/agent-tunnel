//! The agent apps that `plug` registers `agent-tunnel mcp` in, and where each
//! keeps its MCP config, on macOS.

use std::path::{Path, PathBuf};
use std::process::Command;

use anyhow::{Context as _, Result, bail};

use super::mcp_entry::{Format, McpEntry, Presence, Removal, SERVER_NAME};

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
    /// An `agent-tunnel` entry for another program, which `plug` leaves.
    Conflict(PathBuf),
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
        match self {
            Self::ClaudeCode => home.join(".claude"),
            Self::ClaudeDesktop => home.join(CLAUDE_DESKTOP_DIR),
            Self::Codex => home.join(".codex"),
            Self::Cursor => home.join(".cursor"),
            Self::OpenCode => opencode_dir(home),
        }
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
            Self::OpenCode => {
                let path = opencode_dir(home).join("opencode.json");
                return McpEntry {
                    path,
                    format: Format::OpenCode,
                };
            }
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
        let jsonc = opencode_dir(home).join("opencode.jsonc");
        if self == Self::OpenCode && jsonc.is_file() {
            return ClientState::Unreadable(jsonc);
        }
        let entry = self.entry(home);
        match entry.presence(bin) {
            Ok(Presence::Matches) => ClientState::UpToDate,
            Ok(Presence::Differs) => ClientState::OutOfDate,
            Ok(Presence::Missing) => ClientState::NotSetUp,
            Ok(Presence::Foreign) => ClientState::Conflict(entry.path),
            Err(_) => ClientState::Unreadable(entry.path),
        }
    }

    /// Register `bin mcp` in it.
    pub(crate) fn install(self, home: &Path, bin: &str) -> Result<()> {
        if self != Self::ClaudeCode {
            return self.entry(home).install(bin);
        }
        let entry = self.entry(home);
        match entry.presence(bin)? {
            Presence::Matches => return Ok(()),
            Presence::Foreign => bail!(
                "conflict at {}: its `{SERVER_NAME}` entry runs another program",
                entry.path.display()
            ),
            Presence::Missing | Presence::Differs => {}
        }
        if !on_path("claude") {
            bail!("no `claude` on PATH to register with");
        }
        // The entry as it is, its env and args kept, with this binary.
        let (new, old) = entry.json_with_command(bin)?;
        // `add-json` refuses a name that is taken: the old path goes first,
        // and comes back if the new one fails.
        if old.is_some() {
            claude(&["mcp", "remove", "--scope", "user", SERVER_NAME])?;
        }
        let added = claude(&[
            "mcp",
            "add-json",
            "--scope",
            "user",
            SERVER_NAME,
            &new.to_string(),
        ]);
        if let (Err(_), Some(old)) = (&added, old) {
            let _restored = claude(&[
                "mcp",
                "add-json",
                "--scope",
                "user",
                SERVER_NAME,
                &old.to_string(),
            ]);
        }
        added
    }

    /// Remove it, if the entry is ours.
    pub(crate) fn remove(self, home: &Path) -> Result<Removal> {
        if self != Self::ClaudeCode {
            return self.entry(home).remove();
        }
        match self.entry(home).presence("")? {
            Presence::Missing => Ok(Removal::Absent),
            Presence::Foreign => Ok(Removal::Foreign),
            Presence::Matches | Presence::Differs => {
                claude(&["mcp", "remove", "--scope", "user", SERVER_NAME])?;
                Ok(Removal::Removed)
            }
        }
    }
}

/// opencode's config folder: in `XDG_CONFIG_HOME` when that is set.
fn opencode_dir(home: &Path) -> PathBuf {
    match std::env::var_os("XDG_CONFIG_HOME") {
        Some(dir) if !dir.is_empty() => PathBuf::from(dir).join("opencode"),
        _ => home.join(".config/opencode"),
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
