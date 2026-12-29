use xshell::{Shell, cmd};

use crate::TaskOutcome;

/// A doc link that does not resolve is the same drift as a stale comment, and
/// nothing else in the gate would catch it. Every rustdoc warning fails it,
/// and private items are documented too, as in agent-gossip, so the rustdoc
/// lints (`[workspace.lints.rustdoc]`) judge their doc comments as well.
pub(crate) fn run(sh: &Shell, packages: &[String]) -> TaskOutcome {
    cmd!(
        sh,
        "cargo doc {packages...} --no-deps --document-private-items"
    )
    .env("RUSTDOCFLAGS", "-D warnings")
    .quiet()
    .run()?;
    Ok(())
}
