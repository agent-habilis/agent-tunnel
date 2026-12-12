use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::util::{WASM_CRATE, has_wasm_target, output, repo_root, wasm_clang};

pub(crate) fn run(sh: &Shell) -> TaskOutcome {
    output::status("Running", "clippy");
    cmd!(sh, "cargo clippy --workspace --all-targets -- -D warnings")
        .quiet()
        .run()?;
    wasm(sh)
}

/// Clippy on the browser client, for wasm32: it is excluded from the
/// workspace, and it compiles for wasm32 only.
///
/// Skipped with a message, not failed, on a host that cannot build it: a gate
/// that fails for a reason unrelated to the change is a gate people learn to
/// skip.
fn wasm(sh: &Shell) -> TaskOutcome {
    if !has_wasm_target(sh) {
        output::skip("wasm32 clippy (rustup target add wasm32-unknown-unknown)");
        return Ok(());
    }
    let Some(clang) = wasm_clang(sh) else {
        output::skip("wasm32 clippy (no clang that targets wasm32: brew install llvm)");
        return Ok(());
    };
    output::status("Running", "clippy (wasm32, agent-tunnel-wasm)");
    let _guard = sh.push_dir(repo_root().join(WASM_CRATE));
    cmd!(
        sh,
        "cargo clippy --target wasm32-unknown-unknown --all-targets -- -D warnings"
    )
    .env("CC", &clang)
    .env("CC_wasm32_unknown_unknown", &clang)
    .quiet()
    .run()?;
    Ok(())
}
