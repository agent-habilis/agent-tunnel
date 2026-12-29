//! The built runner, started as `cargo run` starts it.

use std::os::unix::fs::PermissionsExt as _;

use xshell::{Shell, cmd};

#[test]
fn a_child_of_the_runner_sees_no_variable_of_cargo_run() {
    let sh = Shell::new().expect("a shell");
    let scratch = std::env::temp_dir().join(format!("restart-{}", std::process::id()));
    sh.create_dir(&scratch).expect("a folder");
    let cargo = scratch.join("cargo");
    let seen = scratch.join("seen");
    sh.write_file(
        &cargo,
        "#!/usr/bin/env bun\n\
         import { appendFileSync } from 'node:fs'\n\
         appendFileSync(process.env.SEEN, `${process.env.CARGO_PKG_NAME ?? 'unset'}\\n`)\n",
    )
    .expect("a fake cargo");
    std::fs::set_permissions(&cargo, std::fs::Permissions::from_mode(0o755)).expect("a mode");
    let mut path = scratch.clone().into_os_string();
    path.push(":");
    path.push(std::env::var_os("PATH").expect("a PATH"));

    let runner = env!("CARGO_BIN_EXE_tasks");
    cmd!(sh, "{runner} audit")
        .env("CARGO_PKG_NAME", "tasks")
        .env("SEEN", &seen)
        .env("PATH", path)
        .quiet()
        .ignore_stderr()
        .run()
        .expect("the runner runs");

    let seen = sh.read_file(&seen).expect("the fake cargo ran");
    sh.remove_path(&scratch).expect("removed");
    assert_ne!(seen, "");
    assert!(seen.lines().all(|name| name == "unset"), "{seen}");
}
