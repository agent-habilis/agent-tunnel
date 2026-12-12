use xshell::{Shell, cmd};

use crate::TaskOutcome;

/// A doc link that does not resolve is the same drift as a stale comment, and
/// nothing else in the gate would catch it. Every rustdoc warning fails it, so
/// a public doc that links to a private item fails too.
pub(crate) fn run(sh: &Shell) -> TaskOutcome {
    cmd!(sh, "cargo doc --workspace --no-deps")
        .env("RUSTDOCFLAGS", "-D warnings")
        .quiet()
        .run()?;
    Ok(())
}
