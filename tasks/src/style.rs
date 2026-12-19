//! The rules of the Google Rust Style Guide that no lint checks, as in
//! agent-gossip: a bun script each under `scripts/`, with its own tests, and
//! its exceptions as counted rows, with a reason, in a `.allow` file next to
//! it. A count is exact: a new hit fails, and so does a row that is stale.

use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::util::repo_root;

/// The scripts, each in `scripts/<name>/<name>.ts` beside `<name>.test.ts`.
const SCRIPTS: &[&str] = &[
    "style-check",
    "macro-rules",
    "pub-trait",
    "module-layout",
    "rust-naming",
];

/// Test each script, then run it on the repository.
pub(crate) fn run(sh: &Shell) -> TaskOutcome {
    let _guard = sh.push_dir(repo_root());
    for name in SCRIPTS {
        let tests = format!("scripts/{name}/{name}.test.ts");
        let script = format!("scripts/{name}/{name}.ts");
        cmd!(sh, "bun test {tests}").quiet().run()?;
        cmd!(sh, "bun {script}").quiet().run()?;
    }
    Ok(())
}
