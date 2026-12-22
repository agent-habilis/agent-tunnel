//! The plug and unplug runs: act on each client, then print the roster.

use std::path::{Path, PathBuf};

use anyhow::{Context as _, Result};

use super::client::{Client, ClientState};
use super::mcp_entry::Removal;
use super::status::{home_path, status, status_warn, warn};

/// The home folder.
fn home() -> Result<PathBuf> {
    std::env::var_os("HOME")
        .filter(|home| !home.is_empty())
        .map(PathBuf::from)
        .context("HOME is not set")
}

/// The path the clients run: this binary as it was started, not its real
/// file, so a Homebrew upgrade (a new Cellar folder behind the same link)
/// keeps working.
fn bin() -> Result<String> {
    let binary = std::env::current_exe().context("find this binary's path")?;
    binary
        .to_str()
        .map(str::to_owned)
        .context("this binary's path is not UTF-8")
}

/// macOS is the only system with its config paths here, for now.
#[cfg(target_os = "macos")]
const fn supported() -> bool {
    true
}

/// Off macOS, say so and change nothing.
#[cfg(not(target_os = "macos"))]
fn supported() -> bool {
    warn("plug and unplug support macOS only for now: nothing changed");
    false
}

/// The clients to act on: those named, else `default`.
fn targets(named: &[Client], default: impl Fn(Client) -> bool) -> Vec<Client> {
    if named.is_empty() {
        return Client::ALL
            .into_iter()
            .filter(|client| default(*client))
            .collect();
    }
    let mut out = Vec::new();
    for client in named {
        if !out.contains(client) {
            out.push(*client);
        }
    }
    out
}

/// Register the server in the named clients, or every one on this machine,
/// then print the roster.
pub(crate) fn plug(named: &[Client]) -> Result<()> {
    if !supported() {
        return Ok(());
    }
    let home = home()?;
    let bin = bin()?;
    let mut failed = 0;
    for client in targets(named, |client| client.detected(&home)) {
        let state = client.state(&home, &bin);
        if !client.detected(&home)
            || matches!(state, ClientState::Unreadable(_) | ClientState::Conflict(_))
        {
            continue;
        }
        if let Err(error) = client.install(&home, &bin) {
            warn(&format!("{}: {error:#}", client.label()));
            failed += 1;
        }
    }
    print_roster(&home, &bin);
    if desktop_running() && Client::ClaudeDesktop.state(&home, &bin) == ClientState::UpToDate {
        warn("Claude Desktop is running: restart it to load agent-tunnel");
    }
    if failed > 0 {
        anyhow::bail!("{failed} app(s) could not be set up");
    }
    Ok(())
}

/// Take the server out of the named clients, or every one that has it.
pub(crate) fn unplug(named: &[Client]) -> Result<()> {
    if !supported() {
        return Ok(());
    }
    let home = home()?;
    let mut acted = 0;
    let mut failed = 0;
    for client in targets(named, |client| client.detected(&home)) {
        let path = home_path(&client.entry(&home).path);
        match client.remove(&home) {
            Ok(Removal::Removed) => {
                status("Unplugging", &format!("{} ({path})", client.label()));
                acted += 1;
            }
            Ok(Removal::Foreign) => status_warn(
                "Skipping",
                &format!(
                    "{} (conflict at {path}: the entry runs another program)",
                    client.label()
                ),
            ),
            Ok(Removal::Absent) if !named.is_empty() => status_warn(
                "Skipping",
                &format!("{} (not present at {path})", client.label()),
            ),
            Ok(Removal::Absent) => {}
            Err(error) => {
                warn(&format!("{}: {error:#}", client.label()));
                failed += 1;
            }
        }
    }
    if acted == 0 {
        warn("nothing to unplug");
    } else {
        let noun = if acted == 1 { "target" } else { "targets" };
        status(
            "Finished",
            &format!("unplugging agent-tunnel · {acted} {noun}"),
        );
    }
    if failed > 0 {
        anyhow::bail!("{failed} app(s) could not be unplugged");
    }
    Ok(())
}

/// Every client, and the server's state in it after the run.
fn print_roster(home: &Path, bin: &str) {
    for client in Client::ALL {
        let label = client.label();
        let path = home_path(&client.entry(home).path);
        match client.state(home, bin) {
            ClientState::UpToDate => status("Installed", &format!("{label} ({path})")),
            ClientState::OutOfDate => status_warn("Out of date", &format!("{label} ({path})")),
            ClientState::Unreadable(config) => status_warn(
                "Skipped",
                &format!("{label} (cannot parse {})", home_path(&config)),
            ),
            ClientState::Conflict(config) => status_warn(
                "Skipped",
                &format!(
                    "{label} (conflict at {}: the entry runs another program)",
                    home_path(&config)
                ),
            ),
            ClientState::NotSetUp => {
                status_warn("Skipped", &format!("{label} (present, not installed)"));
            }
            ClientState::Absent => status_warn("Skipped", &format!("{label} (not detected)")),
        }
    }
}

/// Whether the Claude Desktop app is running: it reads its config at launch.
fn desktop_running() -> bool {
    std::process::Command::new("pgrep")
        .args(["-x", "Claude"])
        .output()
        .is_ok_and(|output| output.status.success())
}
