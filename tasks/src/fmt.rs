use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::util::{WASM_CRATE, repo_root};

// `rustfmt.toml` sets `group_imports`, which only nightly rustfmt honours.
// `rust-toolchain.toml` pins the nightly, so a plain `cargo fmt` is that one.

pub(crate) fn run(sh: &Shell) -> TaskOutcome {
    fmt(sh, &[])
}

pub(crate) fn check(sh: &Shell) -> TaskOutcome {
    fmt(sh, &["--check"])
}

fn fmt(sh: &Shell, args: &[&str]) -> TaskOutcome {
    // The wasm client is excluded from the workspace, so a root `cargo fmt`
    // never reaches it.
    for dir in [".", WASM_CRATE] {
        let _guard = sh.push_dir(repo_root().join(dir));
        cmd!(sh, "cargo fmt --all {args...}").quiet().run()?;
    }
    Ok(())
}
