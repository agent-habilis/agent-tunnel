//! What the diff touches: the git half of `cargo task ci --changed`.

use std::path::Path;

use xshell::{Shell, cmd};

use crate::plan::Plan;
use crate::util::{output, repo_root};

/// The paths that differ from the merge base with `origin/main`: the committed,
/// staged and unstaged changes (a rename counts as the delete and the add), then
/// the untracked files that git does not ignore.
fn files(sh: &Shell, root: &Path) -> Result<Vec<String>, Box<dyn std::error::Error>> {
    let _guard = sh.push_dir(root);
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
    Ok(tracked
        .split('\0')
        .chain(untracked.split('\0'))
        .filter(|path| !path.is_empty())
        .map(str::to_owned)
        .collect())
}

/// The plan of the diff of this checkout.
pub(crate) fn plan(sh: &Shell) -> Result<Plan, Box<dyn std::error::Error>> {
    crate::guard::run(sh)?;
    let files = files(sh, &repo_root())?;
    let plan = Plan::of(&files);
    output::status(
        "Changed",
        &format!("{} files select {}", files.len(), plan.describe()),
    );
    Ok(plan)
}

#[cfg(test)]
mod tests {
    use xshell::{Shell, cmd};

    use super::files;

    #[test]
    fn each_kind_of_change_is_listed() {
        let sh = Shell::new().expect("a shell");
        let root = std::env::temp_dir().join(format!("changed-{}", std::process::id()));
        sh.create_dir(&root).expect("a folder");
        let _guard = sh.push_dir(&root);
        let git = |args: &[&str]| {
            cmd!(
                sh,
                "git -c user.name=t -c user.email=t@t -c commit.gpgsign=false {args...}"
            )
            .quiet()
            .ignore_stdout()
            .run()
            .expect("git runs");
        };
        let write = |file: &str| sh.write_file(file, file).expect("a file");
        git(&["init", "-q"]);
        for file in ["renamed", "deleted", "staged", "same"] {
            write(file);
        }
        git(&["add", "."]);
        git(&["commit", "-qm", "base"]);
        git(&["update-ref", "refs/remotes/origin/main", "HEAD"]);
        git(&["mv", "renamed", "new name"]);
        git(&["commit", "-qm", "rename"]);
        sh.remove_path("deleted").expect("removed");
        sh.write_file("staged", "changed").expect("a file");
        git(&["add", "staged"]);
        write("untracked");
        write("café.txt");

        let mut got = files(&sh, &root).expect("the changes");
        got.sort();
        sh.remove_path(&root).expect("removed");
        assert_eq!(
            got,
            [
                "café.txt",
                "deleted",
                "new name",
                "renamed",
                "staged",
                "untracked"
            ]
        );
    }
}
