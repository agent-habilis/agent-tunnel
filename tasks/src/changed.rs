//! What the diff touches: the git half of `cargo task ci --changed`.

use xshell::{Shell, cmd};

use crate::plan::Plan;
use crate::util::{output, repo_root};

/// The plan of the paths that differ from the merge base with `origin/main`:
/// the committed, staged and unstaged changes (a rename counts as the delete
/// and the add), then the untracked files that git does not ignore.
pub(crate) fn plan(sh: &Shell) -> Result<Plan, Box<dyn std::error::Error>> {
    let unresolved = crate::guard::run(sh)?;
    let _guard = sh.push_dir(repo_root());
    let base = cmd!(sh, "git merge-base HEAD origin/main")
        .quiet()
        .ignore_stderr()
        .read()
        .map_err(|error| {
            format!("cannot find the merge base with origin/main ({error}); fetch it first")
        })?;
    let base = base.trim();
    let tracked = cmd!(sh, "git diff --name-only --no-renames -z {base}")
        .quiet()
        .read()?;
    let untracked = cmd!(sh, "git ls-files --others --exclude-standard -z")
        .quiet()
        .read()?;
    let files: Vec<String> = tracked
        .split('\0')
        .chain(untracked.split('\0'))
        .filter(|path| !path.is_empty())
        .map(str::to_owned)
        .collect();
    let plan = if unresolved.is_empty() {
        Plan::of(&files)
    } else {
        output::status(
            "Guard",
            &format!("cannot resolve a read of {}", unresolved.join(", ")),
        );
        Plan::full()
    };
    output::status(
        "Changed",
        &format!("{} files select {}", files.len(), plan.describe()),
    );
    Ok(plan)
}
