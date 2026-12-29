//! The environment of a plain cargo command, for every command the runner
//! starts. `cargo run`, behind `cargo task`, describes the runner's own package
//! in variables. An inner cargo passes them to build scripts, and one that
//! watches them (`ring`) compiles again, with each crate above it, at each
//! switch between `cargo task` and a plain cargo command.

use std::ffi::OsStr;
use std::io;
use std::process::{Command, ExitCode};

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

/// Under `cargo run`, run this program again without its variables and return
/// the exit of that run. A shell of `xshell` cannot remove a variable from each
/// of its commands, and to change this process's own environment is `unsafe`.
pub(crate) fn restarted() -> io::Result<Option<ExitCode>> {
    if !std::env::vars_os().any(|(name, _)| of_cargo_run(&name)) {
        return Ok(None);
    }
    let mut command = Command::new(std::env::current_exe()?);
    command.args(std::env::args_os().skip(1));
    remove_cargo_run_variables(&mut command);
    replace_with(command).map(Some)
}

/// Become `command`: its signals and its exit are those of the runner.
#[cfg(unix)]
fn replace_with(mut command: Command) -> io::Result<ExitCode> {
    use std::os::unix::process::CommandExt as _;

    Err(command.exec())
}

#[cfg(not(unix))]
fn replace_with(mut command: Command) -> io::Result<ExitCode> {
    let succeeded = command.status()?.success();
    Ok(if succeeded {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    })
}

#[cfg(test)]
mod tests {
    use std::process::Command;

    use super::remove_cargo_run_variables;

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
