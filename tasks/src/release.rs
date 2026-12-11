use xshell::Shell;

use crate::TaskOutcome;

pub(crate) fn run(sh: &Shell) -> TaskOutcome {
    crate::build::run(sh, true)
}
