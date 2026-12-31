//! `git` for this repository. A git hook sets `GIT_DIR` and `GIT_WORK_TREE`,
//! and with them `git` reads the repository that they name.

use xshell::{Cmd, Shell};

/// Take each `GIT_*` variable out of the environment of `command`.
pub(crate) fn without_git_variables(mut command: Cmd<'_>) -> Cmd<'_> {
    for (name, _) in std::env::vars_os() {
        if name.to_str().is_some_and(|name| name.starts_with("GIT_")) {
            command = command.env_remove(name);
        }
    }
    command
}

/// `git`, which finds its repository from the folder of `sh`.
pub(crate) fn git(sh: &Shell) -> Cmd<'_> {
    without_git_variables(sh.cmd("git"))
}
