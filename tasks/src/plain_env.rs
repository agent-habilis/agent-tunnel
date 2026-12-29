//! The environment of a plain cargo command, for every command the runner
//! starts. `cargo run`, behind `cargo task`, describes the runner's own package
//! in variables. An inner cargo passes them to build scripts, and one that
//! watches them (`ring`) compiles again, with each crate above it, at each
//! switch between `cargo task` and a plain cargo command.

use std::ffi::OsStr;
use std::io;
use std::os::unix::process::CommandExt as _;
use std::process::Command;

/// Whether `cargo run` sets `name` to describe the program that it runs.
fn of_cargo_run(name: &OsStr) -> bool {
    name.to_str().is_some_and(|name| {
        name.starts_with("CARGO_PKG_")
            || [
                "CARGO_MANIFEST_DIR",
                "CARGO_MANIFEST_PATH",
                "CARGO_BIN_NAME",
                "CARGO_CRATE_NAME",
                "CARGO_PRIMARY_PACKAGE",
            ]
            .contains(&name)
    })
}

/// Take the variables of `cargo run` out of the environment of `command`.
fn remove_cargo_run_variables(command: &mut Command) {
    for (name, _) in std::env::vars_os().filter(|(name, _)| of_cargo_run(name)) {
        command.env_remove(name);
    }
}

/// Under `cargo run`, replace this process with a run of the same program without
/// its variables, so that its signals and exit are those of the runner. It
/// returns only if there is nothing to remove, or on an error. A shell of
/// `xshell` cannot remove a variable from each of its commands, and to change
/// this process's own environment is `unsafe`.
pub(crate) fn restart() -> io::Result<()> {
    if !std::env::vars_os().any(|(name, _)| of_cargo_run(&name)) {
        return Ok(());
    }
    let mut command = Command::new(std::env::current_exe()?);
    command.args(std::env::args_os().skip(1));
    remove_cargo_run_variables(&mut command);
    Err(command.exec())
}

#[cfg(test)]
mod tests {
    use std::process::Command;

    use super::{of_cargo_run, remove_cargo_run_variables};

    #[test]
    fn what_a_person_sets_stays() {
        for name in ["CARGO_TARGET_DIR", "CARGO_HOME", "CARGO_TERM_COLOR"] {
            assert!(!of_cargo_run(name.as_ref()), "{name}");
        }
    }

    #[test]
    fn a_command_sees_no_variable_of_cargo_run() {
        // `cargo test` sets the same ones for this process.
        assert!(std::env::var_os("CARGO_PKG_NAME").is_some());
        let mut command = Command::new("env");
        remove_cargo_run_variables(&mut command);
        let output = command.output().expect("env runs").stdout;
        let seen: Vec<String> = String::from_utf8_lossy(&output)
            .lines()
            .filter(|line| line.starts_with("CARGO_PKG_") || line.starts_with("CARGO_MANIFEST_"))
            .map(str::to_owned)
            .collect();
        assert!(seen.is_empty(), "{seen:?}");
    }
}
