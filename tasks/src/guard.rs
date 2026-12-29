//! What `plan.rs` takes for granted: no part of the repository reads a source
//! of another part as data, and each path dependency has a rule.

use std::path::Path;

use serde_json::Value;
use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::plan::{Plan, Step};
use crate::util::repo_root;

/// Whether the source at `file` names a source of another part in a string.
/// Coarse, with no parser: a person decides what a hit means.
fn reaches_across(file: &str, text: &str) -> bool {
    let extension = Path::new(file)
        .extension()
        .and_then(|one| one.to_str())
        .unwrap_or_default();
    let mut code = text.lines().map(str::trim).filter(|line| {
        !["//", "/*", "* "]
            .iter()
            .any(|start| line.starts_with(start))
    });
    match extension {
        "rs" => code.any(|line| {
            line.split('"').skip(1).step_by(2).any(|string| {
                string.contains("/web/")
                    || string.contains("/e2e/")
                    || Path::new(string).extension().is_some_and(|one| one == "md")
            })
        }),
        "ts" | "tsx" => code.any(|line| {
            [".rs'", ".rs\"", ".rs`"]
                .iter()
                .any(|end| line.contains(end))
        }),
        _ => false,
    }
}

/// Whether a change of the path dependency runs the checks of `dependent`.
fn covers(dependent: &str, dependency: &str) -> bool {
    let got = Plan::of(&[format!("{dependency}/src/lib.rs")]);
    let name = dependent.rsplit('/').next().unwrap_or_default();
    if name == "agent-tunnel-wasm" {
        got.runs(Step::Wasm)
    } else {
        got.full || got.crates.contains(name)
    }
}

/// The path dependencies, as (the folder of the dependent, that of the
/// dependency). Cargo resolves the ones that the workspace table declares.
fn path_dependencies(sh: &Shell) -> Result<Vec<(String, String)>, Box<dyn std::error::Error>> {
    let _guard = sh.push_dir(repo_root());
    let mut edges = Vec::new();
    for manifest in ["Cargo.toml", "crates/agent-tunnel-wasm/Cargo.toml"] {
        let json = cmd!(
            sh,
            "cargo metadata --format-version 1 --no-deps --offline --manifest-path {manifest}"
        )
        .quiet()
        .read()?;
        let metadata: Value = serde_json::from_str(&json)?;
        let relative = |path: &str| {
            Path::new(path)
                .strip_prefix(repo_root())
                .map(|path| path.to_string_lossy().into_owned())
        };
        for package in metadata["packages"].as_array().into_iter().flatten() {
            let manifest_path = package["manifest_path"].as_str().unwrap_or_default();
            let dependent = relative(manifest_path)?.replace("/Cargo.toml", "");
            let dependencies = package["dependencies"].as_array().into_iter().flatten();
            for path in dependencies.filter_map(|dependency| dependency["path"].as_str()) {
                edges.push((dependent.clone(), relative(path)?));
            }
        }
    }
    Ok(edges)
}

/// The sources that `reaches_across` reads, tracked or new.
fn sources(sh: &Shell) -> Result<Vec<String>, Box<dyn std::error::Error>> {
    let _guard = sh.push_dir(repo_root());
    let listed = cmd!(
        sh,
        "git ls-files -z --cached --others --exclude-standard -- crates web/src e2e"
    )
    .quiet()
    .read()?;
    Ok(listed
        .split('\0')
        .filter(|path| !path.is_empty())
        .map(str::to_owned)
        .collect())
}

/// Fail before `--changed` trusts a plan that the repository no longer fits.
pub(crate) fn run(sh: &Shell) -> TaskOutcome {
    let mut broken = Vec::new();
    for file in sources(sh)? {
        // A deleted file that git still lists has no text.
        let text = std::fs::read_to_string(repo_root().join(&file)).unwrap_or_default();
        if reaches_across(&file, &text) {
            broken.push(format!("{file} names a source of another part"));
        }
    }
    for (dependent, dependency) in path_dependencies(sh)? {
        if !covers(&dependent, &dependency) {
            broken.push(format!("{dependent} depends on {dependency}"));
        }
    }
    if broken.is_empty() {
        return Ok(());
    }
    Err(format!(
        "the rules of tasks/src/plan.rs do not fit, so --changed would skip a reader:\n  {}",
        broken.join("\n  ")
    )
    .into())
}

#[cfg(test)]
mod tests {
    use xshell::Shell;

    use super::{covers, path_dependencies, reaches_across, run, sources};

    const RUST: &str = "crates/agent-tunnel/src/man.rs";
    const TS: &str = "web/src/server/build.ts";

    #[test]
    fn a_string_that_names_a_source_of_another_part_is_a_hit() {
        for line in [
            "include_str!(\"../../../web/src/a.ts\")",
            "let a = root.join(\"x/e2e/run.ts\");",
            "#[doc = include_str!(\"../README.md\")]",
        ] {
            assert!(reaches_across(RUST, line), "{line}");
        }
        for line in ["read('../../crates/a/src/lib.rs')", "const A = `${B}/a.rs`"] {
            assert!(reaches_across(TS, line), "{line}");
        }
    }

    #[test]
    fn a_comment_and_a_name_outside_a_string_are_no_hit() {
        for line in [
            "    /// see \"docs/a.md\"",
            "// \"/web/\"",
            "let web = 1; // /web/",
        ] {
            assert!(!reaches_across(RUST, line), "{line}");
        }
        for line in [
            " * rules as `crates/a/src/mime.rs`, so",
            "import a from './a.ts'",
        ] {
            assert!(!reaches_across(TS, line), "{line}");
        }
    }

    #[test]
    fn the_repository_fits_the_rules() {
        let sh = Shell::new().expect("a shell");
        run(&sh).expect("no hit and no missing rule");
        // Not 0 of each, which would pass with no check.
        assert!(sources(&sh).expect("git answers").len() > 50);
        assert!(path_dependencies(&sh).expect("cargo answers").len() >= 2);
    }

    #[test]
    fn a_path_dependency_with_no_rule_is_missed() {
        // As if the provider came to depend on the browser client.
        assert!(!covers("crates/agent-tunnel", "crates/agent-tunnel-wasm"));
    }
}
