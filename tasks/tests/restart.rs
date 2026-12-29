//! The built runner, started as `cargo run` starts it.

#![cfg(unix)]

use std::os::unix::fs::PermissionsExt as _;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use std::{env, fs, process};

/// The clock alone gives 2 tests of 1 run the same name on macOS.
static NEXT: AtomicUsize = AtomicUsize::new(0);

/// A new folder, gone also after a panic.
struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("a time")
            .as_nanos();
        let next = NEXT.fetch_add(1, Ordering::Relaxed);
        let name = format!("tasks-restart-{}-{nanos}-{next}", process::id());
        let dir = env::temp_dir().join(name);
        fs::create_dir(&dir).expect("a new scratch folder");
        Self(dir)
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        drop(fs::remove_dir_all(&self.0));
    }
}

/// The only `cargo` that the runner can find is an `awk` line, so `audit` prints
/// what each of its children sees.
#[test]
fn a_child_of_the_runner_sees_no_variable_of_cargo_run() {
    let scratch = Scratch::new();
    let cargo = scratch.0.join("cargo");
    let script = r#"#!/usr/bin/awk -f
BEGIN { print "child <" ENVIRON["CARGO_PKG_NAME"] "> <" ENVIRON["CARGO_MANIFEST_DIR"] ">"; exit }
"#;
    fs::write(&cargo, script).expect("the cargo");
    fs::set_permissions(&cargo, fs::Permissions::from_mode(0o755)).expect("executable");

    let output = Command::new(env!("CARGO_BIN_EXE_tasks"))
        .arg("audit")
        .env("PATH", &scratch.0)
        .env("CARGO_PKG_NAME", "tasks")
        .env("CARGO_MANIFEST_DIR", &scratch.0)
        .output()
        .expect("the runner starts");

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "{stderr}");
    assert!(stdout.contains("child <> <>"), "{stdout:?}, {stderr}");
    assert!(
        stdout.lines().all(|line| line == "child <> <>"),
        "{stdout:?}"
    );
}

/// The style check lists the files of this repository with `git`.
#[test]
fn a_style_script_sees_no_git_variable() {
    let scratch = Scratch::new();
    let bun = scratch.0.join("bun");
    let script = r#"#!/usr/bin/awk -f
BEGIN { print "child <" ENVIRON["GIT_DIR"] "> <" ENVIRON["GIT_WORK_TREE"] ">"; exit }
"#;
    fs::write(&bun, script).expect("the bun");
    fs::set_permissions(&bun, fs::Permissions::from_mode(0o755)).expect("executable");

    let output = Command::new(env!("CARGO_BIN_EXE_tasks"))
        .arg("style")
        .env("PATH", &scratch.0)
        .env("GIT_DIR", &scratch.0)
        .env("GIT_WORK_TREE", &scratch.0)
        .output()
        .expect("the runner starts");

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "{stderr}");
    assert!(stdout.contains("child <> <>"), "{stdout:?}, {stderr}");
    assert!(
        stdout.lines().all(|line| line == "child <> <>"),
        "{stdout:?}"
    );
}
