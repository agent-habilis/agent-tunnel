//! The check of the rules in `plan.rs`: a source that reads a file of another
//! folder must run when that file changes.

use std::collections::BTreeSet;
use std::path::{Component, Path, PathBuf};

use serde_json::Value;
use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::plan::{PROTO, Plan, Step, TUNNEL};
use crate::util::repo_root;

/// `path` with its `.` and `..` resolved, without a look at the disk.
fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        if part == Component::ParentDir {
            out.pop();
        } else if part != Component::CurDir {
            out.push(part);
        }
    }
    out
}

/// What makes a Rust source read a file.
const MARKERS: &[&str] = &[
    "include_str!",
    "include_bytes!",
    "include!",
    "#[path",
    "CARGO_MANIFEST_DIR",
];

/// The files that `text`, the source at `file`, reads from outside its folder.
fn targets(file: &str, text: &str) -> Vec<String> {
    let extension = Path::new(file).extension().unwrap_or_default();
    let folder = Path::new(file).parent().unwrap_or_else(|| Path::new(""));
    if extension == "rs" {
        return rust_targets(file, folder, text);
    }
    // A manifest path dependency is cargo's to follow, not a read.
    if !["ts", "tsx", "css"].iter().any(|one| extension == *one) {
        return Vec::new();
    }
    text.split(['"', '\''])
        .filter(|part| part.starts_with("../") && !part.contains('\n'))
        .map(|part| resolve(folder, part))
        .collect()
}

/// The string literals of each read, joined as `concat!` does. The statement or
/// the attribute ends the read, so rustfmt can wrap it.
fn rust_targets(file: &str, folder: &Path, text: &str) -> Vec<String> {
    let crate_dir: PathBuf = Path::new(file).components().take(2).collect();
    MARKERS
        .iter()
        .flat_map(|marker| text.match_indices(marker))
        .filter_map(|(at, _)| {
            let from = text[..at].rfind([';', '{', '}']).map_or(0, |end| end + 1);
            let rest = &text[from..];
            let read = &rest[..rest.find([';', ']']).unwrap_or(rest.len())];
            let path: String = read
                .split('"')
                .skip(1)
                .step_by(2)
                .filter(|part| *part != "CARGO_MANIFEST_DIR")
                .collect();
            if !path.contains("..") {
                return None;
            }
            Some(if read.contains("CARGO_MANIFEST_DIR") {
                resolve(&crate_dir, path.trim_start_matches('/'))
            } else {
                resolve(folder, &path)
            })
        })
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect()
}

fn resolve(base: &Path, relative: &str) -> String {
    normalize(&base.join(relative))
        .to_string_lossy()
        .into_owned()
}

/// Whether the plan of `target` runs the checks of `reader`.
fn covers(reader: &str, target: &str) -> bool {
    let got = Plan::of(&[target.to_owned()]);
    if reader.starts_with("crates/agent-tunnel-wasm/") {
        got.runs(Step::Wasm)
    } else if reader.starts_with("crates/agent-tunnel-proto/") {
        got.full || got.crates.contains(PROTO)
    } else if reader.starts_with("crates/") {
        got.full || got.crates.contains(TUNNEL)
    } else {
        got.runs(Step::Web) || target.starts_with("web/")
    }
}

/// The path dependencies, as (the folder of the dependent, that of the
/// dependency). Cargo resolves the ones that the workspace table declares.
fn path_dependencies(sh: &Shell) -> Result<Vec<(String, String)>, Box<dyn std::error::Error>> {
    let mut edges = Vec::new();
    for manifest in ["Cargo.toml", "crates/agent-tunnel-wasm/Cargo.toml"] {
        let json = cmd!(
            sh,
            "cargo metadata --format-version 1 --no-deps --manifest-path {manifest}"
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

/// The reads and the path dependencies that the rules of `plan.rs` miss, and
/// how many of both there are.
fn check(sh: &Shell) -> Result<(Vec<String>, usize), Box<dyn std::error::Error>> {
    let _guard = sh.push_dir(repo_root());
    let mut pairs = Vec::new();
    let listed = cmd!(sh, "git ls-files -- crates web/src").quiet().read()?;
    for file in listed.lines() {
        let text = std::fs::read_to_string(repo_root().join(file)).unwrap_or_default();
        pairs.extend(
            targets(file, &text)
                .into_iter()
                .map(|target| (file.to_owned(), target)),
        );
    }
    for (dependent, dependency) in path_dependencies(sh)? {
        pairs.push((format!("{dependent}/"), format!("{dependency}/src/lib.rs")));
    }
    let missed = pairs
        .iter()
        .filter(|(reader, target)| !covers(reader, target))
        .map(|(reader, target)| format!("{reader} reads {target}"))
        .collect();
    Ok((missed, pairs.len()))
}

/// Fail on a rule that is missing, before `--changed` trusts the plan.
pub(crate) fn run(sh: &Shell) -> TaskOutcome {
    let (missed, _) = check(sh)?;
    if missed.is_empty() {
        return Ok(());
    }
    Err(format!(
        "tasks/src/plan.rs has no rule for these, so --changed would skip a reader:\n  {}",
        missed.join("\n  ")
    )
    .into())
}

#[cfg(test)]
mod tests {
    use xshell::Shell;

    use super::{check, covers, targets};

    const FILE: &str = "crates/agent-tunnel/src/man.rs";

    #[test]
    fn a_read_over_2_lines_is_found() {
        let text = "const A: &str =\n    include_str!(\n        \"../../../docs/a.txt\"\n    );\n";
        assert_eq!(targets(FILE, text), ["docs/a.txt"]);
    }

    #[test]
    fn a_path_attribute_is_found() {
        let text = "#[path = \"../../other/src/a.rs\"]\nmod a;\n";
        assert_eq!(targets(FILE, text), ["crates/other/src/a.rs"]);
    }

    #[test]
    fn a_read_from_the_manifest_folder_is_found() {
        let text = "include_str!(concat!(env!(\"CARGO_MANIFEST_DIR\"), \"/../../docs/a.txt\"));\n";
        assert_eq!(targets(FILE, text), ["docs/a.txt"]);
    }

    #[test]
    fn each_read_and_path_dependency_of_the_repository_has_a_rule() {
        let sh = Shell::new().expect("a shell");
        let (missed, seen) = check(&sh).expect("git and cargo answer");
        assert!(missed.is_empty(), "{missed:?}");
        assert!(seen > 7, "the check saw only {seen}");
    }

    #[test]
    fn a_path_dependency_with_no_rule_is_missed() {
        // As if the provider came to depend on the browser client.
        assert!(!covers(
            "crates/agent-tunnel/",
            "crates/agent-tunnel-wasm/src/lib.rs"
        ));
    }
}
