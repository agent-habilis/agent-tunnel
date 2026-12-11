use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::util::{WASM_CRATE, output, repo_root};

pub(crate) fn run(sh: &Shell) -> TaskOutcome {
    output::status("Cleaning", "build artifacts");
    cmd!(sh, "cargo clean").quiet().run()?;
    // llvm-cov uses a separate target dir.
    let _ = sh.remove_path(repo_root().join("target/llvm-cov-target"));
    // The browser client is a workspace of its own, with its own target dir.
    let _guard = sh.push_dir(repo_root().join(WASM_CRATE));
    cmd!(sh, "cargo clean").quiet().run()?;
    Ok(())
}
