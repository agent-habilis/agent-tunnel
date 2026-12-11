//! The end-to-end suite in `e2e/`: real providers, the real web app and
//! headless Chrome. Not in the gate: it needs Chrome and public relays, so it
//! runs as a CI workflow of its own (`.github/workflows/e2e.yml`).

use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::util::{output, repo_root};

/// `args` go to `e2e/run.ts`: scenario names or prefixes, `list`, `all`,
/// `--keep`, `--verbose`, `--no-build`. None means `all`.
pub(crate) fn run(sh: &Shell, args: &[String]) -> TaskOutcome {
    let _guard = sh.push_dir(repo_root().join("e2e"));
    if !sh.path_exists("node_modules") {
        output::status("Installing", "e2e dependencies");
        cmd!(sh, "bun install --frozen-lockfile").quiet().run()?;
    }
    output::status("Checking", "e2e types");
    cmd!(sh, "bun run check").quiet().run()?;
    let all = vec!["all".to_owned()];
    let args = if args.is_empty() { &all } else { args };
    cmd!(sh, "bun run.ts {args...}").run()?;
    Ok(())
}
