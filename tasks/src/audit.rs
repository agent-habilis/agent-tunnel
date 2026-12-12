use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::util::{WASM_CRATE, ensure_installed, repo_root};

/// The RustSec advisories of both lockfiles: the native workspace and the
/// browser client's. `deny.toml` holds only the advisories section.
pub(crate) fn run(sh: &Shell) -> TaskOutcome {
    ensure_installed(sh, "cargo-deny", &["deny", "--version"]);
    let root = repo_root();
    let config = root.join("deny.toml");
    for manifest in [
        root.join("Cargo.toml"),
        root.join(WASM_CRATE).join("Cargo.toml"),
    ] {
        cmd!(
            sh,
            "cargo deny --manifest-path {manifest} --locked --config {config} check advisories"
        )
        .quiet()
        .run()?;
    }
    Ok(())
}
