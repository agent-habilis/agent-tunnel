//! The `agent-tunnel` entry in 1 client's MCP config: read, written and
//! removed, with every other entry and key of the file kept as it was.
//!
//! An entry is ours only when it runs a binary named `agent-tunnel` with
//! `mcp` first: a user's own `agent-tunnel` entry, for another tool, is a
//! conflict that `plug` and `unplug` leave alone. Within ours, only the
//! command is rewritten: a user's `env`, extra args or other keys stay.
//!
//! JSON files keep their key order (`serde_json` with `preserve_order`);
//! Codex's TOML keeps its comments and layout (`toml_edit`). A write goes
//! to a temporary file that replaces the config in 1 rename, and only if
//! the config did not change since it was read: an app rewrites its own.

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

/// Whether the entry is there, ours, and launches this binary.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Presence {
    Missing,
    /// Ours, and it runs this binary.
    Matches,
    /// Ours, for another path to `agent-tunnel`.
    Differs,
    /// An `agent-tunnel` entry that runs something else: not ours.
    Foreign,
}

/// What `remove` did.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Removal {
    Removed,
    Absent,
    /// Left alone: the entry is not ours.
    Foreign,
}

/// The entry in the config at `path`.
#[derive(Debug, Clone)]
pub(crate) struct McpEntry {
    pub(crate) path: PathBuf,
    pub(crate) format: Format,
}

/// The program and arguments an entry launches.
struct Launcher {
    command: String,
    args: Vec<String>,
}

impl Launcher {
    /// Ours: a binary named `agent-tunnel`, run as `mcp`.
    fn is_ours(&self) -> bool {
        let name = Path::new(&self.command).file_name();
        name.is_some_and(|name| name == SERVER_NAME)
            && self.args.first().is_some_and(|arg| arg == "mcp")
    }

    fn presence(launcher: Option<Self>, bin: &str) -> Presence {
        match launcher {
            None => Presence::Missing,
            Some(launcher) if !launcher.is_ours() => Presence::Foreign,
            Some(launcher) if launcher.command == bin => Presence::Matches,
            Some(_) => Presence::Differs,
        }
    }
}

impl McpEntry {
    /// Whether the entry is there, ours, and runs `bin mcp`.
    pub(crate) fn presence(&self, bin: &str) -> Result<Presence> {
        let Some(text) = read(&self.path)? else {
            return Ok(Presence::Missing);
        };
        Ok(Launcher::presence(self.launcher(&text)?, bin))
    }

    /// Write the entry, so the client runs `bin mcp`. An entry that runs
    /// `bin` already is not written again; one that is not ours is refused.
    pub(crate) fn install(&self, bin: &str) -> Result<()> {
        let before = read(&self.path)?;
        let text = before.clone().unwrap_or_default();
        match Launcher::presence(self.launcher(&text)?, bin) {
            Presence::Matches => return Ok(()),
            Presence::Foreign => bail!(
                "conflict at {}: its `{SERVER_NAME}` entry runs another program",
                self.path.display()
            ),
            Presence::Missing | Presence::Differs => {}
        }
        let new = match self.format {
            Format::CodexToml => {
                upsert_toml(&text, bin).with_context(|| format!("edit {}", self.path.display()))?
            }
            Format::McpServers | Format::OpenCode => self.upsert_json(&text, bin)?,
        };
        write_atomic(&self.path, before.as_deref(), &new)
    }

    /// Remove the entry, if it is ours.
    pub(crate) fn remove(&self) -> Result<Removal> {
        let Some(text) = read(&self.path)? else {
            return Ok(Removal::Absent);
        };
        match Launcher::presence(self.launcher(&text)?, "") {
            Presence::Missing => return Ok(Removal::Absent),
            Presence::Foreign => return Ok(Removal::Foreign),
            Presence::Matches | Presence::Differs => {}
        }
        let new = match self.format {
            Format::CodexToml => {
                remove_toml(&text).with_context(|| format!("edit {}", self.path.display()))?
            }
            Format::McpServers | Format::OpenCode => self.remove_json(&text)?,
        };
        write_atomic(&self.path, Some(&text), &new)?;
        Ok(Removal::Removed)
    }

    /// The entry's JSON as it is, with `command` set to `bin`, for Claude
    /// Code's `claude mcp add-json`; and the entry as it was, if any.
    pub(crate) fn json_with_command(&self, bin: &str) -> Result<(Value, Option<Value>)> {
        let text = read(&self.path)?.unwrap_or_default();
        let root = if text.trim().is_empty() {
            Value::Null
        } else {
            parse_json(&self.path, &text)?
        };
        let found = root
            .get(self.json_key())
            .and_then(|servers| servers.get(SERVER_NAME));
        let old = found.filter(|entry| !entry.is_null()).cloned();
        let mut new = old
            .clone()
            .unwrap_or_else(|| serde_json::json!({"type": "stdio", "args": ["mcp"]}));
        if let Some(object) = new.as_object_mut() {
            object.insert("command".to_owned(), bin.into());
        }
        Ok((new, old))
    }

    fn json_key(&self) -> &'static str {
        match self.format {
            Format::OpenCode => "mcp",
            Format::McpServers | Format::CodexToml => "mcpServers",
        }
    }

    /// The entry's launcher, or `None` with no entry.
    fn launcher(&self, text: &str) -> Result<Option<Launcher>> {
        if text.trim().is_empty() {
            return Ok(None);
        }
        if self.format == Format::CodexToml {
            let doc: DocumentMut = text
                .parse()
                .with_context(|| format!("parse {}", self.path.display()))?;
            let Some(entry) = doc
                .get("mcp_servers")
                .and_then(|servers| servers.get(SERVER_NAME))
            else {
                return Ok(None);
            };
            let command = entry
                .get("command")
                .and_then(Item::as_str)
                .unwrap_or_default()
                .to_owned();
            let array = entry.get("args").and_then(Item::as_array);
            let args: Vec<String> = array.map_or_else(Vec::new, |array| {
                array.iter().filter_map(toml_str).collect()
            });
            return Ok(Some(Launcher { command, args }));
        }
        let root = parse_json(&self.path, text)?;
        let Some(entry) = root
            .get(self.json_key())
            .and_then(|servers| servers.get(SERVER_NAME))
        else {
            return Ok(None);
        };
        if entry.is_null() {
            return Ok(None);
        }
        let strings = |value: Option<&Value>| -> Vec<String> {
            let items = value
                .and_then(Value::as_array)
                .map(Vec::as_slice)
                .unwrap_or_default();
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        };
        let launcher = if self.format == Format::OpenCode {
            let mut all = strings(entry.get("command"));
            let command = if all.is_empty() {
                String::new()
            } else {
                all.remove(0)
            };
            Launcher { command, args: all }
        } else {
            let command = entry
                .get("command")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned();
            Launcher {
                command,
                args: strings(entry.get("args")),
            }
        };
        Ok(Some(launcher))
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
        let servers = object.entry(self.json_key()).or_insert(Value::Null);
        if servers.is_null() {
            *servers = Value::Object(Map::new());
        }
        let Some(servers) = servers.as_object_mut() else {
            bail!(
                "`{}` in {} is not an object",
                self.json_key(),
                self.path.display()
            );
        };
        let entry = servers.entry(SERVER_NAME).or_insert(Value::Null);
        if entry.is_null() {
            *entry = Value::Object(Map::new());
        }
        let Some(entry) = entry.as_object_mut() else {
            bail!(
                "`{SERVER_NAME}` in {} is not an object",
                self.path.display()
            );
        };
        if self.format == Format::OpenCode {
            let mut command = vec![Value::from(bin)];
            let kept = entry
                .get("command")
                .and_then(Value::as_array)
                .filter(|old| old.get(1) == Some(&Value::from("mcp")));
            command.extend(kept.map_or_else(|| vec![Value::from("mcp")], |old| old[1..].to_vec()));
            entry.insert("type".to_owned(), "local".into());
            entry.insert("command".to_owned(), Value::Array(command));
            entry.entry("enabled").or_insert(Value::Bool(true));
        } else {
            entry.insert("command".to_owned(), bin.into());
            let ours = entry
                .get("args")
                .and_then(Value::as_array)
                .is_some_and(|args| args.first() == Some(&Value::from("mcp")));
            if !ours {
                entry.insert("args".to_owned(), Value::from(vec!["mcp"]));
            }
        }
        pretty(&root)
    }

    fn remove_json(&self, text: &str) -> Result<String> {
        let mut root = parse_json(&self.path, text)?;
        let key = self.json_key();
        if let Some(object) = root.as_object_mut() {
            let servers = object.get_mut(key).and_then(Value::as_object_mut);
            let emptied = servers.is_some_and(|servers| {
                servers.remove(SERVER_NAME);
                servers.is_empty()
            });
            // `plug` may have added the key for this entry alone.
            if emptied {
                object.remove(key);
            }
        }
        pretty(&root)
    }
}

/// A TOML array item as an owned string, if it is one.
fn toml_str(item: &toml_edit::Value) -> Option<String> {
    item.as_str().map(str::to_owned)
}

/// The text of `path`, or `None` when there is no file.
fn read(path: &Path) -> Result<Option<String>> {
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error).with_context(|| format!("read {}", path.display())),
    }
}

/// Replace the file at `path` with `text` in 1 rename, through a symlink
/// to its target, keeping its mode; refused if the file no longer holds
/// `before` (`None`: no file), as an app rewrote it meanwhile.
fn write_atomic(path: &Path, before: Option<&str>, text: &str) -> Result<()> {
    use std::io::Write as _;
    let is_link =
        std::fs::symlink_metadata(path).is_ok_and(|metadata| metadata.file_type().is_symlink());
    let target = match std::fs::canonicalize(path) {
        Ok(target) => target,
        // A link to nothing: a rename would replace the link with a file.
        Err(_) if is_link => bail!(
            "{} is a link to a missing file: fix the link, then run plug again",
            path.display()
        ),
        Err(_) => path.to_path_buf(),
    };
    let dir = target.parent().context("a config path has a folder")?;
    std::fs::create_dir_all(dir).with_context(|| format!("create {}", dir.display()))?;
    let mut temporary = tempfile::Builder::new()
        .prefix(".agent-tunnel-plug")
        .tempfile_in(dir)?;
    temporary.write_all(text.as_bytes())?;
    temporary.as_file().sync_all()?;
    if let Ok(metadata) = std::fs::metadata(&target) {
        std::fs::set_permissions(temporary.path(), metadata.permissions())?;
    }
    if read(&target)?.as_deref() != before {
        bail!("{} changed while plug ran: run it again", path.display());
    }
    temporary
        .persist(&target)
        .with_context(|| format!("write {}", target.display()))?;
    Ok(())
}

fn parse_json(path: &Path, text: &str) -> Result<Value> {
    serde_json::from_str(text).with_context(|| format!("parse {}", path.display()))
}

fn pretty(root: &Value) -> Result<String> {
    Ok(format!("{}\n", serde_json::to_string_pretty(root)?))
}

/// `text` with `[mcp_servers.agent-tunnel]` set to run `bin mcp`, its
/// other args and keys kept.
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
    let args = entry.get("args").and_then(Item::as_array);
    let first = args
        .and_then(|args| args.get(0))
        .and_then(|arg| arg.as_str());
    if first != Some("mcp") {
        entry.insert("args", value(Array::from_iter(["mcp"])));
    }
    Ok(doc.to_string())
}

/// `text` without `[mcp_servers.agent-tunnel]`, and without `mcp_servers`
/// if nothing else is in it.
fn remove_toml(text: &str) -> Result<String> {
    let mut doc: DocumentMut = text.parse()?;
    let emptied = doc
        .get_mut("mcp_servers")
        .and_then(Item::as_table_like_mut)
        .is_some_and(|servers| {
            servers.remove(SERVER_NAME);
            servers.is_empty()
        });
    if emptied {
        doc.remove("mcp_servers");
    }
    Ok(doc.to_string())
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::symlink;

    use super::{Format, McpEntry, Presence, Removal};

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
        assert_eq!(cursor.remove()?, Removal::Removed, "unplug finds the entry");
        let left = std::fs::read_to_string(&cursor.path)?;
        assert!(
            !left.contains("agent-tunnel") && left.contains(r#""other""#),
            "only our entry goes:\n{left}"
        );
        Ok(())
    }

    #[test]
    fn a_second_plug_writes_nothing() -> anyhow::Result<()> {
        let dir = tempfile::tempdir()?;
        let cursor = entry(&dir, "mcp.json", Format::McpServers);
        cursor.install(BIN)?;
        // The user's own layout, which a rewrite would lose.
        let custom = format!("{}\n", std::fs::read_to_string(&cursor.path)?);
        std::fs::write(&cursor.path, &custom)?;
        cursor.install(BIN)?;
        assert_eq!(
            std::fs::read_to_string(&cursor.path)?,
            custom,
            "an up-to-date entry is left byte for byte"
        );
        Ok(())
    }

    #[test]
    fn an_entry_for_another_program_is_neither_taken_nor_removed() -> anyhow::Result<()> {
        let dir = tempfile::tempdir()?;
        let cursor = entry(&dir, "mcp.json", Format::McpServers);
        let theirs = r#"{"mcpServers": {"agent-tunnel": {"command": "npx", "args": ["my-own-thing"], "env": {"K": "v"}}}}"#;
        std::fs::write(&cursor.path, theirs)?;
        assert_eq!(
            cursor.presence(BIN)?,
            Presence::Foreign,
            "npx is not agent-tunnel"
        );
        assert!(cursor.install(BIN).is_err(), "plug reports the conflict");
        assert_eq!(cursor.remove()?, Removal::Foreign, "unplug leaves it");
        assert_eq!(
            std::fs::read_to_string(&cursor.path)?,
            theirs,
            "the user's entry is untouched"
        );
        Ok(())
    }

    #[test]
    fn a_moved_binary_keeps_the_users_args_and_env() -> anyhow::Result<()> {
        let dir = tempfile::tempdir()?;
        let cursor = entry(&dir, "mcp.json", Format::McpServers);
        std::fs::write(
            &cursor.path,
            r#"{"mcpServers": {"agent-tunnel": {"command": "/old/agent-tunnel", "args": ["mcp", "--any-host"], "env": {"K": "v"}}}}"#,
        )?;
        cursor.install(BIN)?;
        let text = std::fs::read_to_string(&cursor.path)?;
        assert!(
            text.contains(BIN) && text.contains("--any-host") && text.contains(r#""K": "v""#),
            "only the command moves:\n{text}"
        );
        Ok(())
    }

    #[test]
    fn null_servers_invalid_json_and_symlinks() -> anyhow::Result<()> {
        let dir = tempfile::tempdir()?;
        let desktop = entry(&dir, "desktop.json", Format::McpServers);
        std::fs::write(&desktop.path, r#"{"mcpServers": null}"#)?;
        desktop.install(BIN)?;
        assert_eq!(
            desktop.presence(BIN)?,
            Presence::Matches,
            "a null server map is an empty one"
        );

        let broken = entry(&dir, "broken.json", Format::McpServers);
        let jsonc = "{\n  // mine\n  \"mcpServers\": {},\n}\n";
        std::fs::write(&broken.path, jsonc)?;
        assert!(
            broken.install(BIN).is_err(),
            "JSONC cannot be edited without losing its comments"
        );
        assert_eq!(
            std::fs::read_to_string(&broken.path)?,
            jsonc,
            "a file that cannot be parsed is left byte for byte"
        );

        let real = dir.path().join("dotfiles/mcp.json");
        std::fs::create_dir_all(dir.path().join("dotfiles"))?;
        std::fs::write(&real, "{}")?;
        let linked = entry(&dir, "linked.json", Format::McpServers);
        symlink(&real, &linked.path)?;
        linked.install(BIN)?;
        assert!(
            std::fs::symlink_metadata(&linked.path)?
                .file_type()
                .is_symlink(),
            "the link stays a link"
        );
        assert!(
            std::fs::read_to_string(&real)?.contains(BIN),
            "the write lands in the link's target"
        );
        Ok(())
    }

    #[test]
    fn a_link_to_nothing_and_a_file_changed_meanwhile_are_refused() -> anyhow::Result<()> {
        let dir = tempfile::tempdir()?;
        let dangling = entry(&dir, "config.toml", Format::CodexToml);
        symlink(dir.path().join("missing.toml"), &dangling.path)?;
        assert!(
            dangling.install(BIN).is_err(),
            "a rename would replace the link with a file"
        );
        assert!(
            std::fs::symlink_metadata(&dangling.path)?
                .file_type()
                .is_symlink(),
            "the user's link stays"
        );

        let cursor = entry(&dir, "mcp.json", Format::McpServers);
        std::fs::write(&cursor.path, "{}")?;
        let raced = super::write_atomic(&cursor.path, Some("{\"old\": 1}"), "{\"ours\": 1}\n");
        assert!(
            raced.is_err(),
            "the app rewrote the file after plug read it"
        );
        assert_eq!(
            std::fs::read_to_string(&cursor.path)?,
            "{}",
            "the app's write wins"
        );
        Ok(())
    }

    #[test]
    fn opencode_gets_a_local_command_and_keeps_enabled() -> anyhow::Result<()> {
        let dir = tempfile::tempdir()?;
        let opencode = entry(&dir, "opencode.json", Format::OpenCode);
        std::fs::write(
            &opencode.path,
            r#"{"mcp": {"agent-tunnel": {"command": ["/old/agent-tunnel", "mcp"], "enabled": false}}}"#,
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
        assert_eq!(opencode.remove()?, Removal::Removed, "unplug finds it");
        assert!(
            !std::fs::read_to_string(&opencode.path)?.contains("\"mcp\""),
            "the emptied server map goes too"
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
        assert!(
            text.contains("[mcp_servers.agent-tunnel]\ncommand = \"/opt/homebrew/bin/agent-tunnel\"\nargs = [\"mcp\"]"),
            "a table of its own:\n{text}"
        );
        assert!(
            !text.contains("[mcp_servers]\n"),
            "no empty parent header:\n{text}"
        );
        assert_eq!(codex.remove()?, Removal::Removed, "unplug finds the table");
        assert_eq!(
            std::fs::read_to_string(&codex.path)?,
            "# my settings\nmodel = \"o5\"\n",
            "and leaves the file as it was"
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
