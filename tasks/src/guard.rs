//! The check of the rules in `plan.rs`: a source that reads a file of another
//! folder must run when that file changes.

use std::collections::BTreeSet;
use std::path::{Component, Path, PathBuf};

use serde_json::Value;
use xshell::{Shell, cmd};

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
            let read = statement(text, at);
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

/// Whether `text` reads a file that `targets` cannot name: a path from a name,
/// or one that `join` builds. Such a source can read any file.
fn unresolved(file: &str, text: &str) -> bool {
    let extension = Path::new(file).extension().unwrap_or_default();
    if extension == "rs" {
        rust_unresolved(text)
    } else {
        ["ts", "tsx"].iter().any(|one| extension == *one) && joins_parent(text)
    }
}

/// The statement or the attribute that holds the byte at `at`.
fn statement(text: &str, at: usize) -> &str {
    let from = text[..at].rfind([';', '{', '}']).map_or(0, |end| end + 1);
    let rest = &text[from..];
    &rest[..rest.find([';', ']']).unwrap_or(rest.len())]
}

fn rust_unresolved(text: &str) -> bool {
    let include_of_a_name = ["include_str!", "include_bytes!", "include!"]
        .iter()
        .flat_map(|marker| text.match_indices(marker))
        .any(|(at, marker)| {
            let rest = &text[at + marker.len()..];
            let argument = &rest[..rest.find([';', ']']).unwrap_or(rest.len())];
            let other_env = argument.matches("env!(").count()
                > argument.matches("env!(\"CARGO_MANIFEST_DIR\")").count();
            let literal = argument
                .split('"')
                .skip(1)
                .step_by(2)
                .any(|part| part != "CARGO_MANIFEST_DIR");
            other_env || !literal
        });
    let joined_manifest_dir = text
        .match_indices("CARGO_MANIFEST_DIR")
        .any(|(at, _)| statement(text, at).contains(".join("));
    include_of_a_name || joined_manifest_dir || text.contains(".join(\"..")
}

/// Whether a `join` or `resolve` call takes `..` as a part.
fn joins_parent(text: &str) -> bool {
    ["join(", "resolve("]
        .iter()
        .flat_map(|call| text.match_indices(call))
        .any(|(at, call)| {
            let rest = &text[at + call.len()..];
            let mut open = 1_usize;
            let end = rest.find(|next| {
                open = match next {
                    '(' => open + 1,
                    ')' => open - 1,
                    _ => open,
                };
                open == 0
            });
            let arguments = &rest[..end.unwrap_or(rest.len())];
            arguments.contains("'..'") || arguments.contains("\"..\"")
        })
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

/// What `check` saw in the repository.
struct Reads {
    /// The reads and the path dependencies that the rules of `plan.rs` miss.
    missed: Vec<String>,
    /// The sources with a read that the check cannot resolve.
    unresolved: Vec<String>,
    /// How many reads and path dependencies it resolved.
    #[cfg(test)]
    seen: usize,
}

fn check(sh: &Shell) -> Result<Reads, Box<dyn std::error::Error>> {
    let _guard = sh.push_dir(repo_root());
    let mut pairs = Vec::new();
    let mut blind = Vec::new();
    let listed = cmd!(sh, "git ls-files -- crates web/src").quiet().read()?;
    for file in listed.lines() {
        let text = std::fs::read_to_string(repo_root().join(file)).unwrap_or_default();
        if unresolved(file, &text) {
            blind.push(file.to_owned());
        }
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
    Ok(Reads {
        missed,
        unresolved: blind,
        #[cfg(test)]
        seen: pairs.len(),
    })
}

/// Fail on a rule that is missing, before `--changed` trusts the plan. Returns
/// the sources whose reads are unknown: with one, no rule is enough.
pub(crate) fn run(sh: &Shell) -> Result<Vec<String>, Box<dyn std::error::Error>> {
    let Reads {
        missed, unresolved, ..
    } = check(sh)?;
    if missed.is_empty() {
        return Ok(unresolved);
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

    use super::{check, covers, targets, unresolved};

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
    fn a_read_that_is_not_a_literal_is_unresolved() {
        let out_dir = "include!(concat!(env!(\"OUT_DIR\"), \"/a.rs\"));\n";
        assert!(unresolved(FILE, out_dir));
        assert!(unresolved(FILE, "const A: &str = include_str!(NAME);\n"));
        assert!(!unresolved(
            FILE,
            "const A: &str = include_str!(\"a.css\");\n"
        ));
    }

    #[test]
    fn a_read_built_with_join_is_unresolved() {
        assert!(unresolved(
            FILE,
            "let a = dir.join(\"..\").join(\"docs\");\n"
        ));
        let manifest = "let a = Path::new(env!(\"CARGO_MANIFEST_DIR\")).join(NAME);\n";
        assert!(unresolved(FILE, manifest));
        let web = "web/src/server/a.ts";
        assert!(unresolved(
            web,
            "const A = path.join(WEB, '..', 'fixtures')\n"
        ));
        assert!(unresolved(
            web,
            "path.resolve(\n  import.meta.dir,\n  \"..\",\n)\n"
        ));
        assert!(!unresolved(
            web,
            "path.join(dir, name); parts.join('..\\n')\n"
        ));
    }

    #[test]
    fn each_read_and_path_dependency_of_the_repository_has_a_rule() {
        let sh = Shell::new().expect("a shell");
        let reads = check(&sh).expect("git and cargo answer");
        assert!(reads.missed.is_empty(), "{:?}", reads.missed);
        // One would make each `--changed` run the full gate.
        assert!(reads.unresolved.is_empty(), "{:?}", reads.unresolved);
        assert!(reads.seen > 7, "the check saw only {}", reads.seen);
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
