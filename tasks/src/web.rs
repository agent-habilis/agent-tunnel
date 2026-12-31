use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::util::{bun_workspace, output, repo_root};

/// `bun fmt --check` on the repository.
pub(crate) fn fmt_check(sh: &Shell) -> TaskOutcome {
    let _guard = sh.push_dir(repo_root());
    cmd!(sh, "bun fmt --check").quiet().run()?;
    Ok(())
}

/// The TypeScript of the repo, with Bun's own tools only: `bun check` on each
/// project (the scripts, `web/`, `e2e/`), `bun lint`, `bun fmt --check`, and
/// the `bun test` suites of `web/`.
pub(crate) fn run(sh: &Shell) -> TaskOutcome {
    bun_workspace(sh)?;
    // The pages import the wasm glue, so `bun check` needs the glue of the
    // present sources. Build a stale one in the dev profile, which has the
    // same types and compiles faster.
    crate::web_wasm::refresh(sh)?;
    let _guard = sh.push_dir(repo_root());
    output::status(
        "Testing",
        "the staleness rule of the wasm glue and the e2e shards",
    );
    cmd!(
        sh,
        "bun test scripts/wasm-inputs.test.ts scripts/dockerfile.test.ts e2e/lib/shard.test.ts"
    )
    .quiet()
    .run()?;
    output::status("Checking", "TypeScript types");
    cmd!(sh, "bun scripts/typecheck.ts").quiet().run()?;
    output::status("Checking", "TypeScript lints");
    cmd!(sh, "bun lint").quiet().run()?;
    output::status("Checking", "TypeScript formatting");
    fmt_check(sh)?;
    output::status("Running", "web tests");
    let _web = sh.push_dir("web");
    cmd!(sh, "bun test").quiet().run()?;
    Ok(())
}
