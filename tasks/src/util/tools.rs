//! The tools a task needs: whether they are here, and getting them.

use std::fs;
use std::path::Path;

use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::util::{output, repo_root};

/// Install `krate` via `cargo install --locked` if the probe command
/// (`check`) fails. Best-effort: a probe or install hiccup must not
/// abort the calling task. Its own command surfaces a clear error if
/// the tool is genuinely missing.
pub(crate) fn ensure_installed(sh: &Shell, krate: &str, check: &[&str]) {
    let ok = cmd!(sh, "cargo {check...}")
        .quiet()
        .ignore_stdout()
        .ignore_stderr()
        .run()
        .is_ok();

    if !ok {
        output::status("Installing", krate);
        let _ = cmd!(sh, "cargo install --locked {krate}").quiet().run();
    }
}

/// Whether `bun` is on PATH.
pub(crate) fn has_bun(sh: &Shell) -> bool {
    cmd!(sh, "bun --version")
        .quiet()
        .ignore_stdout()
        .ignore_stderr()
        .run()
        .is_ok()
}

/// The oldest Bun with the tools the gate runs: `bun check`, `bun lint` and
/// `bun fmt`. The same as `packageManager` in the root package.json.
const BUN_MINIMUM: (u32, u32) = (1, 5);

/// Make the repo's Bun workspace ready: a recent enough Bun, and the root
/// `node_modules` (the type declarations of Bun, its only dev dependency).
/// The install runs on a cold checkout and after a change of `bun.lock` only, so the network stays
/// off the critical path of a gate that otherwise needs none.
pub(crate) fn bun_workspace(sh: &Shell) -> TaskOutcome {
    let version = cmd!(sh, "bun --version").quiet().read()?;
    let mut parts = version.trim().split('.').map(str::parse::<u32>);
    let found = (
        parts.next().and_then(Result::ok).unwrap_or(0),
        parts.next().and_then(Result::ok).unwrap_or(0),
    );
    if found < BUN_MINIMUM {
        let (major, minor) = BUN_MINIMUM;
        return Err(format!(
            "bun {version} is too old: the gate needs bun {major}.{minor} or newer"
        )
        .into());
    }
    let _guard = sh.push_dir(repo_root());
    install_if_stale(&repo_root(), || {
        output::status("Installing", "the Bun workspace");
        cmd!(sh, "bun install --frozen-lockfile").quiet().run()?;
        Ok(())
    })
}

/// The lockfile of the last install is kept in `node_modules`, so that an install that failed or
/// never ran leaves none.
fn install_if_stale(root: &Path, install: impl FnOnce() -> TaskOutcome) -> TaskOutcome {
    let lock = fs::read(root.join("bun.lock"))?;
    let modules = root.join("node_modules");
    let installed = modules.join(".tasks-bun.lock");
    if fs::read(&installed).is_ok_and(|last| last == lock) {
        return Ok(());
    }
    // Bun can change node_modules and then fail.
    if installed.exists() {
        fs::remove_file(&installed)?;
    }
    install()?;
    fs::create_dir_all(&modules)?;
    fs::write(installed, lock)?;
    Ok(())
}

/// Whether rustup has the wasm32 target, which `rust-toolchain.toml` asks for.
pub(crate) fn has_wasm_target(sh: &Shell) -> bool {
    cmd!(sh, "rustup target list --installed")
        .quiet()
        .read()
        .is_ok_and(|targets| {
            targets
                .lines()
                .any(|target| target == "wasm32-unknown-unknown")
        })
}

/// A clang that can emit `wasm32`, or `None`.
///
/// Apple clang ships no wasm backend, so `ring`'s C core fails to build with
/// the default `cc` on macOS. Homebrew LLVM does have one (the same lookup as
/// `scripts/tools.ts`). Returns `None` rather than guessing so the caller can
/// skip with a message instead of failing a run on an unrelated host.
pub(crate) fn wasm_clang(sh: &Shell) -> Option<String> {
    for candidate in [
        "/opt/homebrew/opt/llvm/bin/clang",
        "/usr/local/opt/llvm/bin/clang",
    ] {
        if sh.path_exists(candidate) {
            return Some(candidate.to_owned());
        }
    }
    // A non-Apple clang on PATH (most Linux hosts) targets wasm32 fine.
    let version = cmd!(sh, "clang --version")
        .quiet()
        .ignore_status()
        .read()
        .ok()?;
    (!version.contains("Apple clang")).then(|| "clang".to_owned())
}

#[cfg(test)]
mod tests {
    use std::{env, fs, process};

    use super::install_if_stale;

    #[test]
    fn the_install_runs_again_only_when_the_lockfile_changed() {
        let root = env::temp_dir().join(format!("tasks-install-{}", process::id()));
        fs::create_dir(&root).expect("an old folder could hold another lockfile");
        let mut installed = [false; 5];
        let starts = [
            ("a", false),
            ("a", false),
            ("b", true),
            ("b", false),
            ("b", false),
        ];
        for (slot, (lock, fails)) in installed.iter_mut().zip(starts) {
            fs::write(root.join("bun.lock"), lock).expect("the new folder is writable");
            let install = || {
                *slot = true;
                fs::create_dir_all(root.join("node_modules"))?;
                (!fails).then_some(()).ok_or_else(|| "no network".into())
            };
            assert_eq!(install_if_stale(&root, install).is_err(), fails);
        }
        fs::remove_dir_all(&root).expect("this test made the folder");
        assert_eq!(installed, [true, false, true, true, false]);
    }

    #[test]
    fn a_failed_install_leaves_no_record_of_the_one_before_it() {
        let root = env::temp_dir().join(format!("tasks-install-failed-{}", process::id()));
        fs::create_dir(&root).expect("an old folder could hold another lockfile");
        let start = |lock: &str, fails: bool| {
            fs::write(root.join("bun.lock"), lock).expect("the new folder is writable");
            let mut ran = false;
            let outcome = install_if_stale(&root, || {
                ran = true;
                fs::create_dir_all(root.join("node_modules"))?;
                (!fails).then_some(()).ok_or_else(|| "no network".into())
            });
            assert_eq!(outcome.is_err(), fails);
            ran
        };
        start("a", false);
        start("b", true);
        let ran = start("a", false);
        fs::remove_dir_all(&root).expect("this test made the folder");
        assert!(ran, "the failed install can have left other packages");
    }
}
