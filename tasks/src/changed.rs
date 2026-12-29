//! What the diff touches: the git half of `cargo task ci --changed`.

use std::path::Path;

use xshell::{Cmd, Shell, cmd};

use crate::plan::Plan;
use crate::util::{output, repo_root};

/// `git` reads the repository of its folder, and not one that a variable names:
/// a git hook sets `GIT_DIR`.
fn without_git_variables(mut git: Cmd<'_>) -> Cmd<'_> {
    for (name, _) in std::env::vars_os() {
        if name.to_str().is_some_and(|name| name.starts_with("GIT_")) {
            git = git.env_remove(name);
        }
    }
    git
}

/// The paths that differ from the merge base with `origin/main`: the committed,
/// staged and unstaged changes (a rename counts as the delete and the add), then
/// the untracked files that git does not ignore.
fn files(sh: &Shell, root: &Path) -> Result<Vec<String>, Box<dyn std::error::Error>> {
    let _guard = sh.push_dir(root);
    let base = without_git_variables(cmd!(sh, "git merge-base HEAD origin/main"))
        .quiet()
        .ignore_stderr()
        .read()
        .map_err(|error| {
            format!("cannot find the merge base with origin/main ({error}); fetch it first")
        })?;
    let base = base.trim();
    let tracked = without_git_variables(cmd!(sh, "git diff --name-only --no-renames -z {base}"))
        .quiet()
        .read()?;
    let untracked = without_git_variables(cmd!(sh, "git ls-files --others --exclude-standard -z"))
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

    use super::{files, without_git_variables};

    #[test]
    fn a_git_dir_of_the_caller_stays_unchanged() {
        let sh = Shell::new().expect("a shell");
        let other = std::env::temp_dir().join(format!("changed-other-{}", std::process::id()));
        sh.create_dir(&other).expect("a folder");
        let _guard = sh.push_dir(&other);
        let git = |args: &str| {
            let args = args.split(' ');
            without_git_variables(cmd!(
                sh,
                "git -c user.name=t -c user.email=t@t -c commit.gpgsign=false -c core.hooksPath=/dev/null {args...}"
            ))
            .quiet()
            .read()
            .expect("git runs")
        };
        git("init -q");
        git("commit -q --allow-empty -m other");
        let state = || {
            [
                git("rev-parse HEAD"),
                git("status --porcelain"),
                git("for-each-ref"),
            ]
        };
        let before = state();

        let me = std::env::current_exe().expect("this test binary");
        let git_dir = other.join(".git");
        let child = cmd!(
            sh,
            "{me} --exact changed::tests::each_kind_of_change_is_listed"
        )
        .env("GIT_DIR", git_dir)
        .quiet()
        .ignore_status()
        .output()
        .expect("the test binary runs");

        let after = state();
        sh.remove_path(&other).expect("removed");
        assert_eq!(after, before);
        assert!(child.status.success());
        let out = String::from_utf8_lossy(&child.stdout);
        assert!(out.contains("1 passed"), "{out}");
    }

    #[test]
    fn each_kind_of_change_is_listed() {
        let sh = Shell::new().expect("a shell");
        let root = std::env::temp_dir().join(format!("changed-{}", std::process::id()));
        sh.create_dir(&root).expect("a folder");
        let _guard = sh.push_dir(&root);
        let git = |args: &[&str]| {
            without_git_variables(cmd!(
                sh,
                "git -c user.name=t -c user.email=t@t -c commit.gpgsign=false -c core.hooksPath=/dev/null {args...}"
            ))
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
