//! What `plan.rs` takes for granted: no part of the repository reads a source
//! of another part as data, and each path dependency has a rule.

use std::io::ErrorKind;
use std::path::Path;

use serde_json::Value;
use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::plan::{Plan, Step};
use crate::util::{git, repo_root};

/// What makes a Rust source compile the text of another file.
const INCLUDES: [&str; 4] = ["#[path", "include!", "include_str!", "include_bytes!"];

/// How a TypeScript source reads a file, builds the path of one, or starts a process that can read
/// one.
const READERS: [&str; 9] = [
    "node:fs",
    "Bun.file",
    "import.meta.dir",
    "join(",
    "resolve(",
    "Bun.spawn",
    "node:child_process",
    "from 'bun'",
    "from \"bun\"",
];

/// Whether the source at `file` names a source of another part in a string.
/// Coarse, with no parser: a person decides what a hit means. `prose` are the
/// names of the Markdown files that select no step.
fn reaches_across(file: &str, text: &str, prose: &[String]) -> bool {
    let extension = Path::new(file)
        .extension()
        .and_then(|one| one.to_str())
        .unwrap_or_default();
    let code: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|line| {
            !["//", "/*", "* "]
                .iter()
                .any(|start| line.starts_with(start))
        })
        .collect();
    match extension {
        "rs" => {
            let strings = code
                .iter()
                .flat_map(|line| line.split('"').skip(1).step_by(2));
            strings.into_iter().any(|string| {
                string.contains("/web/")
                    || string.contains("/e2e/")
                    || Path::new(string).extension().is_some_and(|one| one == "md")
                    || is_a_source_above(string)
            }) || includes_a_source_above(&code.join(" "))
        }
        "ts" | "tsx" => typescript_reaches_across(&code, prose),
        _ => false,
    }
}

/// A bare prose name is no proof of a read: the web app shows Markdown, so `README.md` is also
/// plain data. It counts only in a source that can reach a file. A path to prose always counts.
fn typescript_reaches_across(code: &[&str], prose: &[String]) -> bool {
    let reads = code
        .iter()
        .any(|line| READERS.iter().any(|reader| line.contains(reader)));
    code.iter().any(|line| {
        ['\'', '"', '`'].iter().any(|quote| {
            line.contains(&format!(".rs{quote}"))
                || prose.iter().any(|name| {
                    line.contains(&format!("/{name}{quote}"))
                        || reads && line.contains(&format!("{quote}{name}{quote}"))
                })
        })
    })
}

/// An include or a `#[path` of a Rust source that is above this one: that of
/// another crate. The string can be on the next line.
fn includes_a_source_above(code: &str) -> bool {
    INCLUDES
        .iter()
        .flat_map(|marker| {
            code.match_indices(marker)
                .map(|(at, found)| argument(&code[at + found.len()..]))
        })
        // The strings of 1 argument make 1 path: `concat!` can split it.
        .map(|argument| argument.split('"').skip(1).step_by(2).collect::<String>())
        .any(|path| is_a_source_above(&path))
}

fn is_a_source_above(path: &str) -> bool {
    path.contains("..") && Path::new(path).extension().is_some_and(|one| one == "rs")
}

/// The argument at the start of `rest`: up to the parenthesis that closes a
/// macro, or the bracket that closes `#[path`.
fn argument(rest: &str) -> &str {
    let mut open = 0_usize;
    let end = rest.find(|next| {
        match next {
            '(' => open += 1,
            ')' => open = open.saturating_sub(1),
            _ => {}
        }
        open == 0 && (next == ')' || next == ']')
    });
    &rest[..end.unwrap_or(rest.len())]
}

/// The names of the Markdown files that `plan.rs` gives no step.
fn prose(sh: &Shell) -> Result<Vec<String>, Box<dyn std::error::Error>> {
    let _guard = sh.push_dir(repo_root());
    let listed = git(sh)
        .args([
            "ls-files",
            "-z",
            "--cached",
            "--others",
            "--exclude-standard",
            "--",
            "*.md",
        ])
        .quiet()
        .read()?;
    Ok(listed
        .split('\0')
        .filter(|path| !path.is_empty() && Plan::of(&[(*path).to_owned()]) == Plan::default())
        .filter_map(|path| path.rsplit('/').next().map(str::to_owned))
        .collect())
}

/// The text of a source; a file that git lists and that is deleted has none.
fn text_of(path: &Path) -> Result<String, Box<dyn std::error::Error>> {
    match std::fs::read(path) {
        Ok(bytes) => Ok(String::from_utf8_lossy(&bytes).into_owned()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(String::new()),
        Err(error) => Err(format!("cannot read {}: {error}", path.display()).into()),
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
    let listed = git(sh)
        .args([
            "ls-files",
            "-z",
            "--cached",
            "--others",
            "--exclude-standard",
            "--",
            "crates",
            "web",
            "e2e",
        ])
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
    let prose = prose(sh)?;
    // Only these have a form that `reaches_across` reads. An image is not read.
    let code = |file: &String| {
        Path::new(file)
            .extension()
            .is_some_and(|one| one == "rs" || one == "ts" || one == "tsx")
    };
    for file in sources(sh)?.into_iter().filter(code) {
        if reaches_across(&file, &text_of(&repo_root().join(&file))?, &prose) {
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
    use std::path::Path;

    use xshell::Shell;

    use super::{covers, path_dependencies, prose, reaches_across, run, sources, text_of};

    fn names() -> Vec<String> {
        ["README.md", "pipe.md"].map(str::to_owned).to_vec()
    }

    const RUST: &str = "crates/agent-tunnel/src/man.rs";
    const TS: &str = "web/src/server/build.ts";

    #[test]
    fn a_string_that_names_a_source_of_another_part_is_a_hit() {
        for line in [
            "include_str!(\"../../../web/src/a.ts\")",
            "let a = root.join(\"x/e2e/run.ts\");",
            "#[doc = include_str!(\"../README.md\")]",
        ] {
            assert!(reaches_across(RUST, line, &names()), "{line}");
        }
        for line in ["read('../../crates/a/src/lib.rs')", "const A = `${B}/a.rs`"] {
            assert!(reaches_across(TS, line, &names()), "{line}");
        }
    }

    #[test]
    fn a_comment_and_a_name_outside_a_string_are_no_hit() {
        for line in [
            "    /// see \"docs/a.md\"",
            "// \"/web/\"",
            "let web = 1; // /web/",
        ] {
            assert!(!reaches_across(RUST, line, &names()), "{line}");
        }
        for line in [
            " * rules as `crates/a/src/mime.rs`, so",
            "import a from './a.ts'",
        ] {
            assert!(!reaches_across(TS, line, &names()), "{line}");
        }
    }

    #[test]
    fn a_read_of_the_source_of_another_folder_is_a_hit() {
        for text in [
            "#[path = \"../../agent-tunnel-proto/src/head.rs\"]",
            "include!(\"../other.rs\");",
            "include!(concat!(env!(\"CARGO_MANIFEST_DIR\"), \"/../agent-tunnel/src/mime.rs\"));",
            "include_str!(concat!(\"../../agent-tunnel/\", \"src/lib.rs\"))",
            "include!(concat!(\"../\", \"other\", \".rs\"));",
            "const A: &str = include_str!(\n    \"../../x/src/lib.rs\"\n);",
            "std::fs::read_to_string(\"../agent-tunnel/src/lib.rs\")",
        ] {
            assert!(reaches_across(RUST, text, &names()), "{text}");
        }
        for text in [
            "#[path = \"tests/a.rs\"]",
            "include_str!(\"../../fixtures/a.json\")",
        ] {
            assert!(!reaches_across(RUST, text, &names()), "{text}");
        }
    }

    #[test]
    fn a_bare_prose_name_in_a_source_that_reads_nothing_is_no_hit() {
        let text = "import { isMarkdown } from './index.ts'\n\
                    expect(isMarkdown('README.md', 'text/markdown')).toBe(true)";
        assert!(!reaches_across(TS, text, &names()), "{text}");
    }

    #[test]
    fn a_bare_prose_name_in_a_source_that_can_read_a_file_is_a_hit() {
        for reader in [
            "import { readFile } from 'node:fs/promises'",
            "await Bun.file(name).text()",
            "const ROOT = import.meta.dir",
            "join(ROOT, name)",
            "resolve(ROOT, name)",
            "Bun.spawn(['cat', name])",
            "import { execFile } from 'node:child_process'",
            "import { $ } from 'bun'",
            "import { spawn } from \"bun\"",
        ] {
            let text = format!("{reader}\nconst name = 'README.md'");
            assert!(reaches_across(TS, &text, &names()), "{text}");
        }
    }

    #[test]
    fn a_typescript_string_that_names_prose_with_no_step_is_a_hit() {
        for line in [
            "read('../../README.md')",
            "join(ROOT, \"pipe.md\")",
            "join(ROOT, 'docs/pipe.md')",
        ] {
            assert!(reaches_across(TS, line, &names()), "{line}");
        }
        for line in ["answers.set('/notes.md', 1)", "open('f.md')"] {
            assert!(!reaches_across(TS, line, &names()), "{line}");
        }
    }

    #[test]
    fn a_source_that_cannot_be_read_is_an_error_unless_deleted() {
        assert!(text_of(Path::new("a-file-that-is-deleted.rs")).is_ok());
        // A folder cannot be read as a file.
        assert!(text_of(&std::env::temp_dir()).is_err());
    }

    #[test]
    fn the_repository_fits_the_rules() {
        let sh = Shell::new().expect("a shell");
        run(&sh).expect("no hit and no missing rule");
        // Not 0 of each, which would pass with no check.
        assert!(sources(&sh).expect("git answers").len() > 50);
        // The web step runs the tests of this folder too.
        assert!(
            sources(&sh)
                .expect("git answers")
                .contains(&"web/cloudflare/zone.test.ts".to_owned())
        );
        assert!(
            prose(&sh)
                .expect("git answers")
                .contains(&"README.md".to_owned())
        );
        assert!(path_dependencies(&sh).expect("cargo answers").len() >= 2);
    }

    #[test]
    fn a_path_dependency_with_no_rule_is_missed() {
        // As if the provider came to depend on the browser client.
        assert!(!covers("crates/agent-tunnel", "crates/agent-tunnel-wasm"));
    }
}
