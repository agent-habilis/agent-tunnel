use std::fs;

use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::plan::{Plan, Step};
use crate::util::{WASM_CRATE, has_wasm_target, output, repo_root, wasm_clang};

pub(crate) fn run(sh: &Shell, plan: &Plan) -> TaskOutcome {
    same_lints()?;
    if plan.full || !plan.crates.is_empty() {
        let packages = plan.cargo_packages();
        output::status("Running", "clippy");
        cmd!(
            sh,
            "cargo clippy {packages...} --all-targets -- -D warnings"
        )
        .quiet()
        .run()?;
    }
    if plan.runs(Step::Wasm) {
        wasm(sh)?;
    }
    Ok(())
}

/// Clippy on the browser client, for wasm32: it is excluded from the
/// workspace, and it compiles for wasm32 only.
///
/// Skipped with a message, not failed, on a host that cannot build it: a gate
/// that fails for a reason unrelated to the change is a gate people learn to
/// skip.
fn wasm(sh: &Shell) -> TaskOutcome {
    if !has_wasm_target(sh) {
        output::skip("wasm32 clippy (rustup target add wasm32-unknown-unknown)");
        return Ok(());
    }
    let Some(clang) = wasm_clang(sh) else {
        output::skip("wasm32 clippy (no clang that targets wasm32: brew install llvm)");
        return Ok(());
    };
    output::status("Running", "clippy (wasm32, agent-tunnel-wasm)");
    let _guard = sh.push_dir(repo_root().join(WASM_CRATE));
    cmd!(
        sh,
        "cargo clippy --target wasm32-unknown-unknown --all-targets -- -D warnings"
    )
    .env("CC", &clang)
    .env("CC_wasm32_unknown_unknown", &clang)
    .quiet()
    .run()?;
    Ok(())
}

/// The browser client is a workspace of its own, so it cannot inherit the
/// root lint tables: it holds a copy. Fail when the 2 copies differ, on any
/// host, the ones that cannot build wasm32 included.
fn same_lints() -> TaskOutcome {
    let root = fs::read_to_string(repo_root().join("Cargo.toml"))?;
    let wasm = fs::read_to_string(repo_root().join(WASM_CRATE).join("Cargo.toml"))?;
    if lint_tables(&root, "[workspace.lints.") == lint_tables(&wasm, "[lints.") {
        return Ok(());
    }
    Err(format!(
        "the lint tables of {WASM_CRATE}/Cargo.toml differ from those of the root Cargo.toml: copy them over"
    )
    .into())
}

/// The lines of the lint tables of a manifest, from the first table whose
/// header starts with `prefix` to the first table that is not a lint table.
/// Comments and blank lines are left out, and each header is written as
/// `[lints.<tool>]`.
fn lint_tables(manifest: &str, prefix: &str) -> Vec<String> {
    let mut lines = Vec::new();
    let mut inside = false;
    for line in manifest.lines().map(str::trim) {
        if line.starts_with('[') {
            inside = line.starts_with(prefix);
        }
        if inside && !line.is_empty() && !line.starts_with('#') {
            lines.push(line.replacen(prefix, "[lints.", 1));
        }
    }
    lines
}

#[cfg(test)]
mod tests {
    use super::{lint_tables, same_lints};

    #[test]
    fn the_tables_compare_without_comments_or_the_workspace_prefix() {
        let root = "[package]\nname = \"x\"\n\n[workspace.lints.rust]\n# why\nunsafe_code = \"deny\"\n\n[profile.dev]\nopt-level = 1\n";
        let wasm = "[lints.rust]\nunsafe_code = \"deny\"\n[profile.release]\n";
        assert_eq!(
            lint_tables(root, "[workspace.lints."),
            lint_tables(wasm, "[lints.")
        );
        assert_eq!(
            lint_tables(wasm, "[lints."),
            ["[lints.rust]", "unsafe_code = \"deny\""]
        );
    }

    #[test]
    fn the_root_and_the_browser_client_have_the_same_lints() {
        assert!(same_lints().is_ok(), "{:?}", same_lints());
    }
}
