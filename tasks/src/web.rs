use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::util::{output, repo_root};

/// The web app (`web/`): the TypeScript typecheck and the `bun test` suite.
pub(crate) fn run(sh: &Shell) -> TaskOutcome {
    // The pages import the wasm glue, so `tsc` needs it. A fresh checkout has
    // none: build it, in the dev profile, which has the same types and
    // compiles faster.
    if !repo_root()
        .join("crates/agent-tunnel-wasm/dist/agent_tunnel_wasm.d.ts")
        .exists()
    {
        crate::web_wasm::run(sh, true)?;
    }
    install(sh)?;
    let _guard = sh.push_dir(repo_root().join("web"));
    output::status("Checking", "web types");
    cmd!(sh, "bun run check").quiet().run()?;
    output::status("Running", "web tests");
    cmd!(sh, "bun test").quiet().run()?;
    Ok(())
}

/// Install the dependencies of `web/` (visage, from GitHub over SSH), which
/// `web/server.ts` imports. Only on a cold checkout: installing every run would
/// put the network on the critical path of a gate that otherwise needs none.
pub(crate) fn install(sh: &Shell) -> TaskOutcome {
    let _guard = sh.push_dir(repo_root().join("web"));
    if !sh.path_exists("node_modules") {
        output::status("Installing", "web dependencies");
        cmd!(sh, "bun install --frozen-lockfile").quiet().run()?;
    }
    Ok(())
}
