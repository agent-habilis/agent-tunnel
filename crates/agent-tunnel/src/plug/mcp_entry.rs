//! The `agent-tunnel` entry in 1 client's MCP config: read, written and
//! removed, with every other entry and key of the file kept as it was.
//!
//! JSON files keep their key order (`serde_json` with `preserve_order`);
//! Codex's TOML keeps its comments and layout (`toml_edit`). Within the entry,
//! only the keys that launch the server are ours: a user's `env` or other keys
//! stay.

use std::path::{Path, PathBuf};

use anyhow::{Context as _, Result, bail};
use serde_json::{Map, Value};
use toml_edit::{Array, DocumentMut, Item, Table, value};

/// The name of the entry in every config.
pub(crate) const SERVER_NAME: &str = "agent-tunnel";

/// How a client's config holds its MCP servers.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Format {
    /// `{"mcpServers": {"agent-tunnel": {"command", "args"}}}`: Claude
    /// Desktop, Cursor, and Claude Code's `~/.claude.json`.
    McpServers,
    /// `{"mcp": {"agent-tunnel": {"type": "local", "command": [...]}}}`: opencode.
    OpenCode,
    /// `[mcp_servers.agent-tunnel]` with `command` and `args`: Codex.
    CodexToml,
}

/// Whether the entry is there, and launches this binary.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Presence {
    Missing,
    Matches,
    Differs,
}

/// The entry in the config at `path`.
#[derive(Debug, Clone)]
pub(crate) struct McpEntry {
    pub(crate) path: PathBuf,
    pub(crate) format: Format,
}

impl McpEntry {
    /// Whether the entry is there, and runs `bin mcp`.
    pub(crate) fn presence(&self, bin: &str) -> Result<Presence> {
        let Some(text) = read(&self.path)? else {
            return Ok(Presence::Missing);
        };
        match self.format {
            Format::CodexToml => {
                let doc: DocumentMut = text
                    .parse()
                    .with_context(|| format!("parse {}", self.path.display()))?;
                let Some(entry) = doc
                    .get("mcp_servers")
                    .and_then(|servers| servers.get(SERVER_NAME))
                else {
                    return Ok(Presence::Missing);
                };
                let command = entry.get("command").and_then(Item::as_str);
                let array = entry.get("args").and_then(Item::as_array);
                let mcp_args = array.is_some_and(|array| {
                    array.iter().map(toml_edit::Value::as_str).eq([Some("mcp")])
                });
                Ok(if command == Some(bin) && mcp_args {
                    Presence::Matches
                } else {
                    Presence::Differs
                })
            }
            Format::McpServers | Format::OpenCode => {
                let root = parse_json(&self.path, &text)?;
                let Some(entry) = root
                    .get(self.json_key())
                    .and_then(|servers| servers.get(SERVER_NAME))
                else {
                    return Ok(Presence::Missing);
                };
                Ok(if self.json_launches(entry, bin) {
                    Presence::Matches
                } else {
                    Presence::Differs
                })
            }
        }
    }

    /// Write the entry, so the client runs `bin mcp`.
    pub(crate) fn install(&self, bin: &str) -> Result<()> {
        let text = read(&self.path)?.unwrap_or_default();
        let new = match self.format {
            Format::CodexToml => {
                upsert_toml(&text, bin).with_context(|| format!("edit {}", self.path.display()))?
            }
            Format::McpServers | Format::OpenCode => self.upsert_json(&text, bin)?,
        };
        if let Some(dir) = self.path.parent() {
            std::fs::create_dir_all(dir).with_context(|| format!("create {}", dir.display()))?;
        }
        std::fs::write(&self.path, new).with_context(|| format!("write {}", self.path.display()))
    }

    /// Remove the entry. Returns whether there was one.
    pub(crate) fn remove(&self) -> Result<bool> {
        let Some(text) = read(&self.path)? else {
            return Ok(false);
        };
        let new = match self.format {
            Format::CodexToml => {
                let mut doc: DocumentMut = text
                    .parse()
                    .with_context(|| format!("parse {}", self.path.display()))?;
                let Some(servers) = doc.get_mut("mcp_servers").and_then(Item::as_table_like_mut)
                else {
                    return Ok(false);
                };
                if servers.remove(SERVER_NAME).is_none() {
                    return Ok(false);
                }
                doc.to_string()
            }
            Format::McpServers | Format::OpenCode => {
                let mut root = parse_json(&self.path, &text)?;
                let servers = root.get_mut(self.json_key()).and_then(Value::as_object_mut);
                if servers
                    .and_then(|servers| servers.remove(SERVER_NAME))
                    .is_none()
                {
                    return Ok(false);
                }
                pretty(&root)?
            }
        };
        std::fs::write(&self.path, new)
            .with_context(|| format!("write {}", self.path.display()))?;
        Ok(true)
    }

    fn json_key(&self) -> &'static str {
        match self.format {
            Format::OpenCode => "mcp",
            Format::McpServers | Format::CodexToml => "mcpServers",
        }
    }

    fn json_launches(&self, entry: &Value, bin: &str) -> bool {
        match self.format {
            Format::OpenCode => entry.get("command") == Some(&Value::from(vec![bin, "mcp"])),
            Format::McpServers | Format::CodexToml => {
                entry.get("command") == Some(&Value::from(bin))
                    && entry.get("args") == Some(&Value::from(vec!["mcp"]))
            }
        }
    }

    fn upsert_json(&self, text: &str, bin: &str) -> Result<String> {
        let mut root = if text.trim().is_empty() {
            Value::Object(Map::new())
        } else {
            parse_json(&self.path, text)?
        };
        let Some(object) = root.as_object_mut() else {
            bail!("{} is not a JSON object", self.path.display());
        };
        let servers = object
            .entry(self.json_key())
            .or_insert_with(|| Value::Object(Map::new()));
        let Some(servers) = servers.as_object_mut() else {
            bail!(
                "`{}` in {} is not an object",
                self.json_key(),
                self.path.display()
            );
        };
        let entry = servers
            .entry(SERVER_NAME)
            .or_insert_with(|| Value::Object(Map::new()));
        let Some(entry) = entry.as_object_mut() else {
            bail!(
                "`{SERVER_NAME}` in {} is not an object",
                self.path.display()
            );
        };
        match self.format {
            Format::OpenCode => {
                entry.insert("type".to_owned(), "local".into());
                entry.insert("command".to_owned(), Value::from(vec![bin, "mcp"]));
                entry.entry("enabled").or_insert(Value::Bool(true));
            }
            Format::McpServers | Format::CodexToml => {
                entry.insert("command".to_owned(), bin.into());
                entry.insert("args".to_owned(), Value::from(vec!["mcp"]));
            }
        }
        pretty(&root)
    }
}

/// The text of `path`, or `None` when there is no file.
fn read(path: &Path) -> Result<Option<String>> {
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error).with_context(|| format!("read {}", path.display())),
    }
}

fn parse_json(path: &Path, text: &str) -> Result<Value> {
    serde_json::from_str(text).with_context(|| format!("parse {}", path.display()))
}

fn pretty(root: &Value) -> Result<String> {
    Ok(format!("{}\n", serde_json::to_string_pretty(root)?))
}

/// `text` with `[mcp_servers.agent-tunnel]` set to run `bin mcp`.
fn upsert_toml(text: &str, bin: &str) -> Result<String> {
    let mut doc: DocumentMut = text.parse()?;
    // Implicit, so the file gains `[mcp_servers.agent-tunnel]` alone, with no
    // empty `[mcp_servers]` header above it.
    let servers = doc.entry("mcp_servers").or_insert_with(|| {
        let mut table = Table::new();
        table.set_implicit(true);
        Item::Table(table)
    });
    let Some(servers) = servers.as_table_like_mut() else {
        bail!("`mcp_servers` is not a table");
    };
    let entry = servers
        .entry(SERVER_NAME)
        .or_insert(Item::Table(Table::new()));
    let Some(entry) = entry.as_table_like_mut() else {
        bail!("`mcp_servers.{SERVER_NAME}` is not a table");
    };
    entry.insert("command", value(bin));
    entry.insert("args", value(Array::from_iter(["mcp"])));
    Ok(doc.to_string())
}

#[cfg(test)]
mod tests {
    use super::{Format, McpEntry, Presence};

    const BIN: &str = "/opt/homebrew/bin/agent-tunnel";

    fn entry(dir: &tempfile::TempDir, name: &str, format: Format) -> McpEntry {
        McpEntry {
            path: dir.path().join(name),
            format,
        }
    }

    #[test]
    fn a_json_config_keeps_its_other_servers_and_order() -> anyhow::Result<()> {
        let dir = tempfile::tempdir()?;
        let cursor = entry(&dir, "mcp.json", Format::McpServers);
        std::fs::write(
            &cursor.path,
            r#"{"zeta": 1, "mcpServers": {"other": {"command": "x"}}, "alpha": 2}"#,
        )?;
        cursor.install(BIN)?;
        let text = std::fs::read_to_string(&cursor.path)?;
        assert!(
            text.find("zeta") < text.find("alpha"),
            "the user's keys keep their order:\n{text}"
        );
        assert!(text.contains(r#""other""#), "another server stays:\n{text}");
        assert_eq!(
            cursor.presence(BIN)?,
            Presence::Matches,
            "the entry runs this binary's mcp"
        );
        assert_eq!(
            cursor.presence("/elsewhere/agent-tunnel")?,
            Presence::Differs,
            "a moved binary is out of date"
        );
        assert!(cursor.remove()?, "unplug finds the entry");
        let left = std::fs::read_to_string(&cursor.path)?;
        assert!(
            !left.contains("agent-tunnel") && left.contains(r#""other""#),
            "only our entry goes:\n{left}"
        );
        Ok(())
    }

    #[test]
    fn opencode_gets_a_local_command_and_keeps_enabled() -> anyhow::Result<()> {
        let dir = tempfile::tempdir()?;
        let opencode = entry(&dir, "opencode.json", Format::OpenCode);
        std::fs::write(
            &opencode.path,
            r#"{"mcp": {"agent-tunnel": {"enabled": false}}}"#,
        )?;
        opencode.install(BIN)?;
        let text = std::fs::read_to_string(&opencode.path)?;
        assert!(
            text.contains(r#""type": "local""#) && text.contains(r#""enabled": false"#),
            "a user's enabled stays false:\n{text}"
        );
        assert_eq!(
            opencode.presence(BIN)?,
            Presence::Matches,
            "the command array is the binary and mcp"
        );
        Ok(())
    }

    #[test]
    fn codex_toml_keeps_its_comments() -> anyhow::Result<()> {
        let dir = tempfile::tempdir()?;
        let codex = entry(&dir, "config.toml", Format::CodexToml);
        std::fs::write(&codex.path, "# my settings\nmodel = \"o5\"\n")?;
        codex.install(BIN)?;
        let text = std::fs::read_to_string(&codex.path)?;
        assert!(
            text.starts_with("# my settings\nmodel = \"o5\"\n"),
            "the user's lines stay first, comments too:\n{text}"
        );
        assert!(text.contains("[mcp_servers.agent-tunnel]\ncommand = \"/opt/homebrew/bin/agent-tunnel\"\nargs = [\"mcp\"]"), "a table of its own:\n{text}");
        assert!(
            !text.contains("[mcp_servers]\n"),
            "no empty parent header:\n{text}"
        );
        assert!(codex.remove()?, "unplug finds the table");
        assert!(
            !std::fs::read_to_string(&codex.path)?.contains("agent-tunnel"),
            "and removes it"
        );
        Ok(())
    }

    #[test]
    fn a_missing_file_is_missing_and_install_creates_it() -> anyhow::Result<()> {
        let dir = tempfile::tempdir()?;
        let desktop = entry(&dir, "sub/claude_desktop_config.json", Format::McpServers);
        assert_eq!(
            desktop.presence(BIN)?,
            Presence::Missing,
            "no file, no entry"
        );
        desktop.install(BIN)?;
        assert_eq!(
            desktop.presence(BIN)?,
            Presence::Matches,
            "install writes the file and its folder"
        );
        Ok(())
    }
}
