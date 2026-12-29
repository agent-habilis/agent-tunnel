//! Build `crates/agent-tunnel-wasm/` into `crates/agent-tunnel-wasm/dist/`, the
//! glue and the binary that the web server serves.
//!
//! The build lives in `scripts/build-wasm.ts`; this is the entry point the rest
//! of the repo reaches for. It needs the pinned `wasm-bindgen` in `.tools/`
//! (`bun scripts/setup.ts`) and a clang that targets wasm32.

use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::util::{output, repo_root};

/// A dev build, only if `dist/` was not built from the present sources.
pub(crate) fn refresh(sh: &Shell) -> TaskOutcome {
    let _guard = sh.push_dir(repo_root());
    install_bindgen(sh)?;
    cmd!(sh, "bun scripts/build-wasm.ts --debug --if-stale").run()?;
    Ok(())
}

fn install_bindgen(sh: &Shell) -> TaskOutcome {
    if !sh.path_exists(".tools") {
        output::status("Installing", "the pinned wasm-bindgen into .tools/");
        cmd!(sh, "bun scripts/setup.ts").run()?;
    }
    Ok(())
}

pub(crate) fn run(sh: &Shell, debug: bool) -> TaskOutcome {
    let _guard = sh.push_dir(repo_root());
    install_bindgen(sh)?;
    let profile = if debug { "debug" } else { "release" };
    output::status(
        "Building",
        &format!("agent-tunnel-wasm (wasm32, {profile})"),
    );
    let flags: &[&str] = if debug { &["--debug"] } else { &[] };
    cmd!(sh, "bun scripts/build-wasm.ts {flags...}").run()?;
    output::status("Finished", "crates/agent-tunnel-wasm/dist/");
    Ok(())
}
