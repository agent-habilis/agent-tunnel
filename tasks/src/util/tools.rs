//! The tools a task needs: whether they are here, and getting them.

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
/// The install runs on a cold checkout only, so the network stays off the
/// critical path of a gate that otherwise needs none.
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
    if !sh.path_exists("node_modules") {
        output::status("Installing", "the Bun workspace");
        cmd!(sh, "bun install --frozen-lockfile").quiet().run()?;
    }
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

/// Prune `target/` artifacts not touched in the last week. Best-effort:
/// installs `cargo-sweep` on demand and never aborts the calling task.
pub(crate) fn sweep_stale_artifacts(sh: &Shell) {
    ensure_installed(sh, "cargo-sweep", &["sweep", "--version"]);
    output::status("Pruning", "build artifacts older than 7 days");
    let _ = cmd!(sh, "cargo sweep --time 7").quiet().run();
}
