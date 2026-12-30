//! The cleanup of the target folders, with a stand-in for cargo and for `du`.

#![cfg(unix)]

use std::ffi::OsString;
use std::fs::{self, File};
use std::io;
use std::os::unix::fs::PermissionsExt as _;
use std::os::unix::fs::symlink;
use std::os::unix::process::CommandExt as _;
use std::path::PathBuf;
use std::process::{self, Command, ExitStatus, Output, Stdio};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime};
use std::{env, thread};

/// `metadata` names 1 crate by path and the task runner, in a folder of the stand-in: `wasm` for
/// the manifest of the browser client, `target` for the root. `clean` notes its arguments. With
/// `FAKE_STAY`, any other subcommand says that it started and stays.
const FAKE_CARGO: &str = r#"#!/usr/bin/awk -f
BEGIN {
    dir = ENVIRON["FAKE_DIR"]
    all = ""
    for (i = 1; i < ARGC; i++) all = all (i > 1 ? " " : "") ARGV[i]
    wasm = all ~ /agent-tunnel-wasm\/Cargo.toml/
    if (ARGV[1] == "metadata") {
        if (all !~ / --locked( |$)/) print all >> (dir "/unlocked.log")
        print all >> (dir "/metadata.log")
        app = wasm ? "tab" : "app"
        at = index(all, "--manifest-path " dir "/new/") ? "new/" : ""
        # As a lockfile that does not fit, or no network: only the list of all packages fails.
        if (at != "" && ENVIRON["FAKE_NEW_UNREADABLE"] != "" && all !~ / --no-deps( |$)/) exit 101
        target = at (wasm ? "wasm" : "target")
        # As a shared `target-dir`, and as a cargo config that only the new checkout reads.
        if (ENVIRON["FAKE_SHARED"] != "") target = wasm ? "wasm" : "target"
        "/bin/pwd" | getline cwd
        if (ENVIRON["FAKE_NEW_CONFIG"] != "" && cwd ~ /\/new(\/|$)/) target = (ENVIRON["FAKE_NEW_CONFIG"] == "deep" ? "new/not/yet/custom" : "new/custom") (wasm ? "-wasm" : "")
        # As 1 target folder for both workspaces of the new checkout, or one inside the other.
        planned = cwd ~ /\/new(\/|$)/ ? ENVIRON["FAKE_PLANNED"] : ""
        if (planned == "equal") target = "new/one"
        if (planned == "wasm-inside") target = wasm ? "new/outer/inner" : "new/outer"
        if (planned == "native-inside") target = wasm ? "new/outer" : "new/outer/inner"
        # `FAKE_APART` names a checkout, `source` or `new`, with a `build-dir` of its own.
        here = index(all, "--manifest-path " dir "/new/") ? "new" : "source"
        build = ENVIRON["FAKE_APART"] == here ? "apart" : target
        # As a `target-dir` of the new checkout that is another name of the source's.
        if (ENVIRON["FAKE_ALIAS"] != "" && here == "new") build = target = "alias/" (wasm ? "wasm" : "target")
        printf "{\"target_directory\":\"%s/%s\",\"build_directory\":\"%s/%s\",\"packages\":[", dir, target, dir, build
        printf "{\"name\":\"%s\",\"id\":\"path+%s%s\",\"source\":null},", app, at, app
        printf "{\"name\":\"far\",\"id\":\"registry+far\",\"source\":\"registry\"},"
        printf "{\"name\":\"tasks\",\"id\":\"path+tasks\",\"source\":null}]}"
        exit
    }
    if (ARGV[1] == "clean") {
        kept = "clean"
        for (i = 2; i < ARGC; i++) {
            if (ARGV[i] == "--manifest-path") i++
            else kept = kept " " ARGV[i]
        }
        if (ENVIRON["CARGO_TARGET_DIR"] != "") kept = kept " in " ENVIRON["CARGO_TARGET_DIR"]
        if (ENVIRON["CARGO_BUILD_BUILD_DIR"] != "") kept = kept " build " ENVIRON["CARGO_BUILD_BUILD_DIR"]
        gsub(dir "/", "", kept)
        print kept >> (dir "/clean.log")
        exit ENVIRON["FAKE_CLEAN_FAILS"] != ""
    }
    if (ENVIRON["FAKE_STAY"] != "") {
        system("/usr/bin/touch " dir "/started; exec /bin/sleep 60")
    }
    exit
}
"#;

/// Each checkout shares 1 repository, but for one with the name `stranger`.
const FAKE_GIT: &str = r#"#!/usr/bin/perl
# Not awk: the awk of Linux stops at the -C of git, which it reads as an option of its own.
my $at = (grep { m{^/} } @ARGV)[-1];
printf "%s\n%s\n", $at =~ /stranger$/ ? "/other/.git" : "/here/.git", $at;
"#;

/// Each folder has `FAKE_KIB` KiB, and it fails when that is not a number.
const FAKE_DU: &str = r#"#!/usr/bin/perl
# Not awk: an `awk` reads the -sk of `du` as an option of its own.
my ($flags, $folder) = @ARGV;
open(my $log, ">>", "$ENV{FAKE_DIR}/du.log") or die;
print $log "$folder\n";
# As `du`: without -H, a link that it is given has no size.
if (-l $folder && $flags !~ /H/) { print "0\t$folder\n"; exit }
exit 1 if $ENV{FAKE_KIB} < 0;
print "$ENV{FAKE_KIB}\t$folder\n";
"#;

/// 30 GiB, past the limit.
const PAST: &str = "31457280";

/// A fork that runs while a script is open for writing makes the start of the script fail.
static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());

/// A new folder with the stand-ins and the 2 target folders, removed on drop.
struct Fake {
    dir: PathBuf,
    _turn: MutexGuard<'static, ()>,
}

impl Fake {
    fn new(name: &str) -> Self {
        let turn = ONE_AT_A_TIME
            .lock()
            .expect("a red test that had the turn makes the others red");
        let dir = env::temp_dir().join(format!("tasks-claim-{}-{name}", process::id()));
        fs::create_dir(&dir).expect("an old folder could hold another stand-in");
        for (program_name, script) in [("cargo", FAKE_CARGO), ("du", FAKE_DU)] {
            let program = dir.join(program_name);
            fs::write(&program, script).expect("the new folder is writable");
            fs::set_permissions(&program, fs::Permissions::from_mode(0o755))
                .expect("this process owns the file");
        }
        for target in ["target", "wasm"] {
            fs::create_dir(dir.join(target)).expect("the new folder is writable");
        }
        Self { dir, _turn: turn }
    }

    fn command(&self, task: &str, kib: &str) -> Command {
        let mut command = Command::new(env!("CARGO_BIN_EXE_tasks"));
        command
            .arg(task)
            .env("PATH", &self.dir)
            .env("FAKE_DIR", &self.dir)
            .env("FAKE_KIB", kib);
        command
    }

    /// A start that comes long enough after the last one to measure the folders.
    fn run(&self, task: &str, kib: &str) -> Output {
        drop(fs::remove_file(self.dir.join("target/tasks.checked")));
        self.command(task, kib)
            .output()
            .expect("cargo builds the runner before this test")
    }

    /// What the runner asked cargo to clean since the last call.
    fn cleaned(&self) -> String {
        let log = self.dir.join("clean.log");
        let text = fs::read_to_string(&log).unwrap_or_default();
        drop(fs::remove_file(log));
        text
    }

    /// Whether `task` says that it waits, while the test holds the lock as a cleanup does.
    fn waits(&self, task: &str) -> bool {
        let errors = self.dir.join("stderr.log");
        let mut command = self.command(task, PAST);
        command.process_group(0).stdout(Stdio::null());
        command.stderr(File::create(&errors).expect("the folder is writable"));
        let mut runner = command
            .spawn()
            .expect("cargo builds the runner before this test");
        let said = || {
            fs::read_to_string(&errors)
                .expect("this test made the file")
                .contains("Waiting")
        };
        let deadline = Instant::now() + Duration::from_secs(20);
        while !said() && runner.try_wait().ok().flatten().is_none() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(10));
        }
        let waits = said();
        // The group, so that no child of the runner stays.
        let group = format!("-{}", runner.id());
        drop(kill(&group));
        runner.wait().expect("the runner is a child");
        waits
    }

    fn lock(&self) -> File {
        File::create(self.dir.join("target/tasks.lock")).expect("the folder is writable")
    }
}

/// Ends a process group. The `kill` of Linux reads a negative id as an option if no `--` stands
/// before it.
fn kill(group: &str) -> io::Result<ExitStatus> {
    Command::new("/bin/kill")
        .args(["-KILL", "--", group])
        .status()
}

impl Drop for Fake {
    fn drop(&mut self) {
        drop(fs::remove_dir_all(&self.dir));
    }
}

#[test]
fn a_folder_past_the_limit_loses_the_crates_of_this_repository_but_not_the_runner() {
    let fake = Fake::new("past");
    let output = fake.run("test", PAST);
    assert!(
        output.status.success(),
        "the task goes on after the cleanup"
    );
    let clean = "clean --quiet --profile";
    let wasm = "--target wasm32-unknown-unknown -p path+tab";
    assert_eq!(
        fake.cleaned(),
        format!(
            "{clean} dev -p path+app\n\
             {clean} release -p path+app\n\
             {clean} dev {wasm}\n\
             {clean} release {wasm}\n"
        ),
        "the dependencies stay, and the runner does not remove itself"
    );
    let printed = String::from_utf8_lossy(&output.stderr);
    assert!(
        printed.contains("30.0 GiB before, 30.0 GiB after"),
        "{printed}"
    );
}

#[test]
fn the_coverage_folder_loses_the_crates_too() {
    let fake = Fake::new("coverage");
    fs::create_dir(fake.dir.join("target/llvm-cov-target")).expect("the new folder is writable");
    fake.run("test", PAST);
    let log = fake.cleaned();
    let inside = "--profile dev --target-dir target/llvm-cov-target -p path+app";
    assert!(log.contains(inside), "{log}");
}

#[test]
fn a_folder_at_the_limit_is_left_alone() {
    let fake = Fake::new("at-limit");
    assert!(fake.run("test", "20971520").status.success());
    assert_eq!(fake.cleaned(), "", "20 GiB is not past 20 GiB");
}

#[test]
fn a_folder_that_stays_large_is_cleaned_again_only_after_it_grew() {
    let fake = Fake::new("grew");
    fake.run("test", PAST);
    assert_ne!(fake.cleaned(), "", "a folder past its limit stayed");
    fake.run("test", PAST);
    assert_eq!(fake.cleaned(), "", "the same size gives the same result");
    // 35 GiB and 1 KiB.
    fake.run("test", "36700161");
    assert_ne!(fake.cleaned(), "", "it grew by more than 5 GiB");
}

#[test]
fn a_folder_that_a_person_made_smaller_moves_the_next_cleanup_down() {
    let fake = Fake::new("smaller");
    let cleaned: Vec<bool> = [30_u64, 22, 28]
        .iter()
        .map(|gib| {
            fake.run("test", &(gib << 20).to_string());
            !fake.cleaned().is_empty()
        })
        .collect();
    assert_eq!(
        cleaned,
        [true, false, true],
        "after 22 GiB, 28 GiB is 6 GiB of growth"
    );
}

#[test]
fn a_cleanup_that_left_less_than_the_limit_does_not_move_it() {
    let fake = Fake::new("left-small");
    let record = fake.dir.join("target/tasks.cleaned");
    fs::write(record, (16_u64 << 20).to_string()).expect("the new folder is writable");
    fake.run("test", &(21_u64 << 20).to_string());
    assert!(
        fake.cleaned().contains("-p path+app"),
        "21 GiB is past the limit of 20 GiB"
    );
}

#[test]
fn a_folder_past_twice_its_limit_is_named_at_each_check() {
    let fake = Fake::new("twice");
    for start in ["with a cleanup", "without one"] {
        let output = fake.run("test", &(45_u64 << 20).to_string());
        let printed = String::from_utf8_lossy(&output.stderr);
        // Both workspaces have the size that the stand-in says.
        let named = printed
            .lines()
            .filter(|line| line.contains("45.0 GiB; `cargo task clean`"))
            .count();
        assert!(output.status.success(), "the size stops no task {start}");
        assert_eq!(named, 2, "1 line for each folder {start}: {printed}");
    }
}

#[test]
fn a_folder_that_another_task_uses_is_left_alone() {
    let fake = Fake::new("in-use");
    let lock = fake.lock();
    lock.lock_shared().expect("no other process has this file");
    fake.run("test", PAST);
    assert_eq!(
        fake.cleaned(),
        "",
        "a cleanup under a test run removes its programs"
    );
    drop(lock);
    fake.run("test", PAST);
    assert_ne!(fake.cleaned(), "", "a folder past its limit stayed");
}

#[test]
fn a_cleanup_that_fails_warns_and_the_task_goes_on() {
    let fake = Fake::new("no-size");
    let output = fake.run("test", "-1");
    let errors = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "a cleanup is no check: {errors}");
    assert!(
        errors.contains("the cleanup of the target folder"),
        "{errors}"
    );
    assert_eq!(fake.cleaned(), "", "an unknown size removes nothing");
}

#[test]
fn a_task_that_starts_programs_holds_the_folder_and_cleans_nothing() {
    let fake = Fake::new("holds");
    let mut run = fake.command("run", PAST);
    run.env("FAKE_STAY", "1").process_group(0);
    run.stdout(Stdio::null()).stderr(Stdio::null());
    let mut runner = run
        .spawn()
        .expect("cargo builds the runner before this test");
    let deadline = Instant::now() + Duration::from_secs(20);
    while !fake.dir.join("started").exists() && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(10));
    }
    let held = fake.lock().try_lock().is_err();
    // The group, so that no child of the runner stays.
    let group = format!("-{}", runner.id());
    let killed = kill(&group);
    runner.wait().expect("the runner is a child");
    assert!(
        killed.is_ok_and(|status| status.success()),
        "the group ends"
    );
    assert!(held, "a later task could remove a program under this one");
    assert_eq!(fake.cleaned(), "", "`run` removes nothing");
}

#[test]
fn each_task_that_starts_cargo_or_bun_waits_for_a_cleanup_and_says_so() {
    let fake = Fake::new("waits");
    let lock = fake.lock();
    lock.lock().expect("no other process has this file");
    let silent: Vec<&str> = [
        "test", "ci", "lint", "doc", "kani", "web", "web-wasm", "build", "release", "install",
        "run", "dev", "e2e", "coverage",
    ]
    .into_iter()
    .filter(|task| !fake.waits(task))
    .collect();
    assert!(
        silent.is_empty(),
        "a cleanup can remove the files of these tasks: {silent:?}"
    );
    let waiting: Vec<&str> = [
        "fmt",
        "audit",
        "naming",
        "script-language",
        "style",
        "clean",
    ]
    .into_iter()
    .filter(|task| fake.waits(task))
    .collect();
    assert!(waiting.is_empty(), "these start no build: {waiting:?}");
}

#[test]
fn cargo_metadata_cannot_write_a_lock_file() {
    let fake = Fake::new("locked");
    fake.run("test", PAST);
    assert_ne!(fake.cleaned(), "", "both calls of metadata ran");
    let unlocked = fs::read_to_string(fake.dir.join("unlocked.log")).unwrap_or_default();
    assert_eq!(unlocked, "", "a call without --locked can write Cargo.lock");
}

#[test]
fn a_folder_that_another_task_uses_is_still_named_when_it_is_too_large() {
    let fake = Fake::new("in-use-large");
    let lock = fake.lock();
    lock.lock_shared().expect("no other process has this file");
    let output = fake.run("test", &(45_u64 << 20).to_string());
    let printed = String::from_utf8_lossy(&output.stderr);
    let named = printed
        .lines()
        .filter(|line| line.contains("45.0 GiB; `cargo task clean`"))
        .count();
    assert_eq!(
        named, 2,
        "`cargo task dev` can hold the lock for hours: {printed}"
    );
    assert_eq!(fake.cleaned(), "", "a folder in use keeps its files");
}

/// The lines that the stand-ins wrote to `log` since the last call.
fn calls(fake: &Fake, log: &str) -> usize {
    let path = fake.dir.join(log);
    let count = fs::read_to_string(&path)
        .unwrap_or_default()
        .lines()
        .count();
    drop(fs::remove_file(path));
    count
}

/// A start with no change to the record of the last check.
fn next_start(fake: &Fake) -> (usize, usize) {
    let output = fake.command("test", "1").output();
    assert!(
        output.is_ok_and(|output| output.status.success()),
        "the task runs"
    );
    (calls(fake, "du.log"), calls(fake, "metadata.log"))
}

#[test]
fn a_start_soon_after_a_check_measures_no_folder() {
    let fake = Fake::new("young");
    assert_eq!(
        next_start(&fake).0,
        2,
        "no record yet: 1 du for each folder"
    );
    assert_eq!(
        next_start(&fake),
        (0, 1),
        "no du, and only the metadata call that names the folder of the lock"
    );
}

#[test]
fn an_old_check_or_one_from_the_future_is_done_again() {
    let fake = Fake::new("old");
    next_start(&fake);
    let now = SystemTime::now();
    for (when, at) in [
        ("31 minutes ago", now - Duration::from_mins(31)),
        ("in 1 hour", now + Duration::from_hours(1)),
    ] {
        File::options()
            .write(true)
            .open(fake.dir.join("target/tasks.checked"))
            .and_then(|record| record.set_modified(at))
            .expect("the last start left the record");
        assert_eq!(next_start(&fake).0, 2, "checked {when}");
        assert_eq!(next_start(&fake).0, 0, "that check counts from now");
    }
}

#[test]
fn a_record_that_cannot_be_written_warns_and_the_cleanup_still_runs() {
    let fake = Fake::new("no-record");
    // A folder with that name, and its change time is new, as after a full disk.
    fs::create_dir(fake.dir.join("target/tasks.checked")).expect("the new folder is writable");
    let output = fake
        .command("test", PAST)
        .output()
        .expect("cargo builds the runner before this test");
    let errors = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "a cleanup is no check: {errors}");
    assert!(
        errors.contains("the cleanup of the target folder"),
        "{errors}"
    );
    assert_ne!(
        fake.cleaned(),
        "",
        "a full disk is when the cleanup is needed most"
    );
}

#[test]
fn a_held_lock_moves_the_next_check_to_5_minutes_later() {
    let fake = Fake::new("held");
    let lock = fake.lock();
    lock.lock_shared().expect("no other process has this file");
    next_start(&fake);
    drop(lock);
    let pass = |minutes: u64| {
        let record = File::options()
            .write(true)
            .open(fake.dir.join("target/tasks.checked"))
            .expect("the last start left the record");
        let at = record.metadata().and_then(|data| data.modified());
        let earlier = at.expect("a file has a change time") - Duration::from_mins(minutes);
        record.set_modified(earlier).expect("the file is open");
    };
    pass(4);
    assert_eq!(next_start(&fake).0, 0, "4 minutes is too soon");
    pass(2);
    assert_eq!(
        next_start(&fake).0,
        2,
        "no cleanup ran, so 6 minutes is enough"
    );
}

/// A checkout to warm, and builds of this one: `debug` and the triple can be kept, `kani` cannot.
fn warm_fake(name: &str) -> (Fake, PathBuf) {
    let fake = Fake::new(name);
    symlink("/bin/cp", fake.dir.join("cp")).expect("the folder is writable");
    let git = fake.dir.join("git");
    fs::write(&git, FAKE_GIT).expect("the folder is writable");
    fs::set_permissions(&git, fs::Permissions::from_mode(0o755))
        .expect("this process owns the file");
    for record in ["tasks.cleaned", "tasks.checked"] {
        fs::write(fake.dir.join("target").join(record), "1").expect("the folder is writable");
    }
    for folder in ["target/debug", "target/kani", "wasm/wasm32-unknown-unknown"] {
        let build = fake.dir.join(folder).join("build");
        fs::create_dir_all(&build).expect("the folder is writable");
        fs::write(build.join("built"), "").expect("the folder is writable");
    }
    for file in [
        "target/debug/agent-tunnel",
        "target/release/libapp.rlib",
        "wasm/wasm32-unknown-unknown/release/app.wasm",
    ] {
        fs::create_dir_all(fake.dir.join(file).parent().expect("a folder"))
            .expect("the folder is writable");
        fs::write(fake.dir.join(file), "").expect("the folder is writable");
    }
    let new = fake.dir.join("new");
    fs::create_dir_all(new.join("crates/agent-tunnel-wasm")).expect("the folder is writable");
    (fake, new)
}

#[test]
fn warm_gives_a_checkout_the_build_without_the_crates_of_this_repository() {
    let (fake, new) = warm_fake("warm");
    let output = fake
        .command("warm", PAST)
        .arg(&new)
        .output()
        .expect("the runner starts");
    let printed = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "{printed}");
    assert!(new.join("target/debug/build/built").is_file());
    assert!(
        new.join("wasm/wasm32-unknown-unknown/build/built")
            .is_file()
    );
    assert!(
        !new.join("target/kani").exists(),
        "`cargo clean` does not reach it"
    );
    assert!(!new.join("target.tmp").exists());
    for file in [
        "target/debug/agent-tunnel",
        "target/release/libapp.rlib",
        "wasm/wasm32-unknown-unknown/release/app.wasm",
    ] {
        assert!(!new.join(file).exists(), "{file} is a build of the source");
    }
    for record in ["tasks.lock", "tasks.cleaned", "tasks.checked"] {
        assert!(
            !new.join("target").join(record).exists(),
            "{record} is of the source"
        );
    }
    let log = fake.cleaned();
    let wasm = "--target wasm32-unknown-unknown -p path+tab -p path+tasks";
    for expected in [
        "--profile dev -p path+app -p path+tasks in new/target.tmp",
        "--profile release -p path+app -p path+tasks in new/target.tmp",
        &format!("--profile dev {wasm} in new/wasm.tmp"),
        &format!("--profile release {wasm} in new/wasm.tmp"),
        // A crate that only the new checkout still has.
        "--profile dev -p path+new/app -p path+tasks in new/target.tmp",
        "--profile release --target wasm32-unknown-unknown -p path+new/tab -p path+tasks in new/wasm.tmp",
    ] {
        assert!(log.contains(expected), "{expected}: {log}");
    }
}

#[test]
fn warm_refuses_a_checkout_that_has_a_target_folder() {
    let (fake, new) = warm_fake("warm-refused");
    fs::create_dir(new.join("target")).expect("the folder is writable");
    let output = fake
        .command("warm", PAST)
        .arg(&new)
        .output()
        .expect("the runner starts");
    let printed = String::from_utf8_lossy(&output.stderr);
    assert!(
        !output.status.success() && printed.contains("already has"),
        "{printed}"
    );
    assert!(!new.join("target/debug").exists());
    assert!(
        !new.join("wasm").exists(),
        "it checks both folders before it copies one"
    );
}

#[test]
fn warm_that_stops_leaves_no_target_folder() {
    let (fake, new) = warm_fake("warm-stopped");
    let mut command = fake.command("warm", PAST);
    let output = command.arg(&new).env("FAKE_CLEAN_FAILS", "1").output();
    assert!(!output.expect("the runner starts").status.success());
    assert!(
        !new.join("target").exists(),
        "the crates are still in the copy"
    );
}

#[test]
fn warm_waits_while_a_task_uses_the_folder_that_it_copies() {
    let (fake, new) = warm_fake("warm-waits");
    let lock = fake.lock();
    lock.lock_shared().expect("no one else has the file");
    let errors = File::create(fake.dir.join("stderr.log")).expect("the folder is writable");
    let mut command = fake.command("warm", PAST);
    command.arg(&new).stdout(Stdio::null()).stderr(errors);
    let mut runner = command.spawn().expect("the runner starts");
    let deadline = Instant::now() + Duration::from_secs(20);
    let said = || {
        fs::read_to_string(fake.dir.join("stderr.log")).is_ok_and(|text| text.contains("Waiting"))
    };
    while !said() && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(10));
    }
    assert!(said() && !new.join("target").exists());
    lock.unlock().expect("this test holds the lock");
    assert!(runner.wait().expect("the runner is a child").success());
    assert!(new.join("target/debug/build/built").is_file());
}

#[test]
fn warm_refuses_a_folder_that_is_no_checkout_of_this_repository() {
    let (fake, _) = warm_fake("warm-stranger");
    let stranger = fake.dir.join("stranger");
    fs::create_dir(&stranger).expect("the folder is writable");
    let output = fake
        .command("warm", PAST)
        .arg(&stranger)
        .output()
        .expect("the runner starts");
    let printed = String::from_utf8_lossy(&output.stderr);
    assert!(
        !output.status.success() && printed.contains("no checkout of this repository"),
        "{printed}"
    );
    assert!(!stranger.join("target").exists());
}

#[test]
fn warm_names_the_folder_of_a_run_that_stopped_and_keeps_it() {
    let (fake, new) = warm_fake("warm-half");
    fs::create_dir(new.join("target.tmp")).expect("the folder is writable");
    let output = fake
        .command("warm", PAST)
        .arg(&new)
        .output()
        .expect("the runner starts");
    let printed = String::from_utf8_lossy(&output.stderr);
    assert!(
        !output.status.success() && printed.contains("new/target.tmp"),
        "{printed}"
    );
    assert!(new.join("target.tmp").is_dir(), "a person deletes it");
    assert!(!new.join("target").exists());
}

#[test]
fn warm_says_that_this_checkout_is_the_source() {
    let (fake, _) = warm_fake("warm-self");
    let source = concat!(env!("CARGO_MANIFEST_DIR"), "/..");
    let output = fake
        .command("warm", PAST)
        .arg(source)
        .output()
        .expect("the runner starts");
    let printed = String::from_utf8_lossy(&output.stderr);
    assert!(
        !output.status.success() && printed.contains("is the source"),
        "{printed}"
    );
    assert!(!printed.contains("delete"), "{printed}");
}

#[test]
fn warm_reads_the_crates_of_both_checkouts_before_it_copies() {
    let (fake, new) = warm_fake("warm-unreadable");
    let mut command = fake.command("warm", PAST);
    command.arg(&new).env("FAKE_NEW_UNREADABLE", "1");
    let output = command.output().expect("the runner starts");
    let printed = String::from_utf8_lossy(&output.stderr);
    assert!(!output.status.success(), "{printed}");
    assert!(
        printed.contains("cannot read the crates of") && printed.contains("warm-unreadable/new"),
        "{printed}"
    );
    assert!(!new.join("target.tmp").exists(), "nothing was copied");
}

#[test]
fn warm_refuses_a_target_folder_with_a_link_to_a_folder() {
    for (name, link) in [
        ("warm-link", "target"),
        ("warm-link-profile", "target/debug"),
    ] {
        let (fake, new) = warm_fake(name);
        let elsewhere = fake.dir.join("elsewhere");
        fs::rename(fake.dir.join(link), &elsewhere).expect("the folder is writable");
        symlink(&elsewhere, fake.dir.join(link)).expect("the folder is writable");
        let program = fake.dir.join("target/debug/agent-tunnel");
        let output = fake.command("warm", PAST).arg(&new).output();
        let output = output.expect("the runner starts");
        let printed = String::from_utf8_lossy(&output.stderr);
        assert!(
            program.is_file(),
            "{link}: warm removed a build of the source"
        );
        assert!(
            !output.status.success() && printed.contains("is a link"),
            "{link}: {printed}"
        );
        assert!(!new.join("target").exists(), "{link}");
    }
}

#[test]
fn warm_puts_the_copy_where_cargo_builds_in_the_new_checkout() {
    let (fake, new) = warm_fake("warm-config");
    let mut command = fake.command("warm", PAST);
    let output = command.arg(&new).env("FAKE_NEW_CONFIG", "1").output();
    let output = output.expect("the runner starts");
    let printed = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "{printed}");
    assert!(new.join("custom/debug/build/built").is_file(), "{printed}");
    assert!(!new.join("target").exists());
}

#[test]
fn warm_says_that_the_2_checkouts_share_the_target_folder() {
    let (fake, new) = warm_fake("warm-shared");
    let mut command = fake.command("warm", PAST);
    let output = command.arg(&new).env("FAKE_SHARED", "1").output();
    let output = output.expect("the runner starts");
    let printed = String::from_utf8_lossy(&output.stderr);
    assert!(
        !output.status.success() && printed.contains("share the target folder"),
        "{printed}"
    );
    assert!(
        printed.contains("nothing to warm") && !printed.contains("delete"),
        "{printed}"
    );
}

#[test]
fn warm_refuses_a_build_folder_apart_from_the_target_folder() {
    for apart in ["source", "new"] {
        let (fake, new) = warm_fake(&format!("warm-apart-{apart}"));
        let mut command = fake.command("warm", PAST);
        let output = command.arg(&new).env("FAKE_APART", apart).output();
        let output = output.expect("the runner starts");
        let printed = String::from_utf8_lossy(&output.stderr);
        assert!(
            !output.status.success() && printed.contains("build-dir"),
            "{apart}: {printed}"
        );
        assert_eq!(fake.cleaned(), "", "{apart}: nothing to clean");
        assert!(!new.join("target").exists(), "{apart}");
    }
}

#[test]
fn warm_cleans_no_build_folder_but_the_copy() {
    let (fake, new) = warm_fake("warm-build-env");
    let mut command = fake.command("warm", PAST);
    let output = command.arg(&new).output().expect("the runner starts");
    assert!(output.status.success());
    let log = fake.cleaned();
    for line in log.lines() {
        let copy = line
            .split(" in ")
            .nth(1)
            .and_then(|rest| rest.split(' ').next());
        let build = line.split(" build ").nth(1);
        assert!(copy.is_some() && build == copy, "{line}");
    }
}

#[test]
fn warm_knows_2_names_of_1_target_folder() {
    let (fake, new) = warm_fake("warm-alias");
    symlink(&fake.dir, fake.dir.join("alias")).expect("the folder is writable");
    let mut command = fake.command("warm", PAST);
    let output = command.arg(&new).env("FAKE_ALIAS", "1").output();
    let output = output.expect("the runner starts");
    let printed = String::from_utf8_lossy(&output.stderr);
    assert!(
        !output.status.success() && printed.contains("nothing to warm"),
        "{printed}"
    );
}

#[test]
fn warm_refuses_a_link_in_the_folder_of_a_triple() {
    let (fake, new) = warm_fake("warm-link-triple");
    let build = fake.dir.join("wasm/wasm32-unknown-unknown/release/build");
    fs::create_dir_all(&build).expect("the folder is writable");
    let elsewhere = fake.dir.join("elsewhere");
    fs::create_dir(&elsewhere).expect("the folder is writable");
    symlink(&elsewhere, build.join("ring")).expect("the folder is writable");
    let output = fake.command("warm", PAST).arg(&new).output();
    let output = output.expect("the runner starts");
    let printed = String::from_utf8_lossy(&output.stderr);
    assert!(
        !output.status.success() && printed.contains("is a link"),
        "{printed}"
    );
}

#[test]
fn warm_copies_no_incremental_folder() {
    let (fake, new) = warm_fake("warm-incremental");
    // `cargo clean -p` leaves the one of a build script.
    let folders = [
        "target/debug/incremental",
        "target/release/incremental",
        "wasm/wasm32-unknown-unknown/release/incremental",
    ];
    for folder in folders {
        fs::create_dir_all(fake.dir.join(folder).join("build_script_build-1a"))
            .expect("the folder is writable");
    }
    let output = fake.command("warm", PAST).arg(&new).output();
    assert!(output.expect("the runner starts").status.success());
    for folder in folders {
        assert!(
            fake.dir.join(folder).is_dir(),
            "{folder} of the source stays"
        );
        assert!(!new.join(folder).exists(), "{folder}");
    }
}

#[test]
fn a_target_folder_that_is_a_link_has_the_size_of_its_folder() {
    let fake = Fake::new("linked-target");
    fs::rename(fake.dir.join("target"), fake.dir.join("elsewhere"))
        .expect("the folder is writable");
    symlink(fake.dir.join("elsewhere"), fake.dir.join("target")).expect("the folder is writable");
    assert!(fake.run("test", PAST).status.success());
    // `app` is the crate of the linked folder, not of the browser client.
    let log = fake.cleaned();
    assert!(log.contains("-p path+app"), "{log}");
}

#[test]
fn warm_makes_the_parent_of_a_target_folder_that_has_none() {
    let (fake, new) = warm_fake("warm-no-parent");
    let mut command = fake.command("warm", PAST);
    let output = command.arg(&new).env("FAKE_NEW_CONFIG", "deep").output();
    let output = output.expect("the runner starts");
    let printed = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "{printed}");
    assert!(
        new.join("not/yet/custom/debug/build/built").is_file(),
        "{printed}"
    );
}

/// `warm` with 2 target folders that cannot both exist: what it says, and what it leaves.
fn warm_planned(planned: &str) -> (String, Vec<OsString>) {
    let (fake, new) = warm_fake(&format!("warm-planned-{planned}"));
    let mut command = fake.command("warm", PAST);
    let output = command.arg(&new).env("FAKE_PLANNED", planned).output();
    let output = output.expect("the runner starts");
    let printed = String::from_utf8_lossy(&output.stderr).into_owned();
    assert!(!output.status.success(), "{planned}: {printed}");
    let left = fs::read_dir(&new).expect("the checkout stays");
    let left = left.map(|entry| entry.expect("the folder is readable").file_name());
    (printed, left.collect())
}

#[test]
fn warm_refuses_1_target_folder_for_both_workspaces() {
    let (printed, left) = warm_planned("equal");
    assert!(
        printed.contains("new/one and ") && printed.contains("give each workspace"),
        "{printed}"
    );
    assert_eq!(left, ["crates"], "{printed}");
}

#[test]
fn warm_refuses_a_target_folder_inside_the_other_one() {
    for planned in ["wasm-inside", "native-inside"] {
        let (printed, left) = warm_planned(planned);
        assert!(
            printed.contains("new/outer and ") || printed.contains("new/outer/inner and "),
            "{planned}: {printed}"
        );
        assert!(
            printed.contains("give each workspace"),
            "{planned}: {printed}"
        );
        assert_eq!(left, ["crates"], "{planned}: {printed}");
    }
}
