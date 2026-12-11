use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::util::{output, repo_root};

pub(crate) fn run(sh: &Shell) -> TaskOutcome {
    output::status("Installing", "agent-tunnel");
    // Absolute, not `--path crates/agent-tunnel`: no task changes directory,
    // so a relative path would only resolve from the workspace root.
    let pkg = repo_root().join("crates/agent-tunnel");
    // `--force`: the crate version rarely changes between builds, and without
    // it `cargo install` skips the rebuild and leaves a stale binary.
    // `--locked`: build with Cargo.lock, not a fresh resolve.
    cmd!(sh, "cargo install --path {pkg} --force --locked")
        .quiet()
        .run()?;
    output::status("Installed", "~/.cargo/bin/agent-tunnel");
    Ok(())
}
