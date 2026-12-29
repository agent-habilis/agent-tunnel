//! Which steps of the gate a diff can change the result of: the pure half of
//! `cargo task ci --changed`.
//!
//! Nothing here runs git or cargo. A path that no rule knows selects the whole
//! gate, so a new folder is checked too much until it has a rule.

use std::collections::BTreeSet;
use std::path::Path;

pub(crate) const PROTO: &str = "agent-tunnel-proto";
pub(crate) const TUNNEL: &str = "agent-tunnel";

/// A step of the gate that is not one of a native crate.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Step {
    /// Clippy on the browser client.
    Wasm,
    /// The TypeScript types, lints and web tests.
    Web,
    /// The style rules of the Rust sources.
    Style,
    /// The tests of the style scripts.
    StyleTests,
}

impl Step {
    const fn name(self) -> &'static str {
        match self {
            Self::Wasm => "the browser client",
            Self::Web => "the web app",
            Self::Style => "the style rules",
            Self::StyleTests => "the style tests",
        }
    }
}

/// The steps that a diff selects. The checks that do not compile and take no
/// time (names, script languages, `bun fmt`) are not here: they always run.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(crate) struct Plan {
    /// The whole gate. The other fields say nothing then.
    pub(crate) full: bool,
    /// The native crates to lint, test and document.
    pub(crate) crates: BTreeSet<&'static str>,
    steps: BTreeSet<Step>,
}

impl Plan {
    /// Whether the gate runs this step.
    pub(crate) fn runs(&self, step: Step) -> bool {
        self.full || self.steps.contains(&step)
    }

    /// Every step.
    pub(crate) fn full() -> Self {
        Self {
            full: true,
            ..Self::default()
        }
    }

    /// The package flags of the cargo steps.
    pub(crate) fn cargo_packages(&self) -> Vec<String> {
        if self.full {
            return vec!["--workspace".to_owned()];
        }
        self.crates
            .iter()
            .flat_map(|name| ["-p".to_owned(), (*name).to_owned()])
            .collect()
    }

    /// What the plan selects, for the status line.
    pub(crate) fn describe(&self) -> String {
        if self.full {
            return "the whole gate".to_owned();
        }
        let mut parts: Vec<&str> = self.crates.iter().copied().collect();
        parts.extend(self.steps.iter().map(|step| step.name()));
        if parts.is_empty() {
            return "only the checks that always run".to_owned();
        }
        parts.join(", ")
    }

    /// The plan of the changed paths, relative to the repository root.
    pub(crate) fn of(changed: &[String]) -> Self {
        let mut plan = Self::default();
        for path in changed {
            plan.add(path);
        }
        plan
    }

    fn add(&mut self, path: &str) {
        match path {
            // Both sides read these: the server's listing and the browser's
            // are 1 page.
            "crates/agent-tunnel/src/listing.css"
            | "fixtures/listing-cases.json"
            | "fixtures/encoding-cases.json" => {
                self.native(&[TUNNEL]);
                self.steps.insert(Step::Web);
            }
            // `agent-tunnel man` prints it (`include_str!`).
            "docs/manual.txt" => self.native(&[TUNNEL]),
            // They build the glue that the web app imports.
            "scripts/build-wasm.ts" | "scripts/setup.ts" | "scripts/tools.ts" => {
                self.steps.extend([Step::Wasm, Step::Web]);
            }
            "package.json" | "bun.lock" | "bunfig.toml" | "tsconfig.json" => {
                self.steps.extend([Step::Web, Step::StyleTests]);
            }
            "LICENSE" => {}
            _ => self.add_tree(path),
        }
    }

    /// A path that only its folder says something about.
    fn add_tree(&mut self, path: &str) {
        let top_level_prose = !path.contains('/') && is_markdown(path);
        if path.starts_with("crates/agent-tunnel/") {
            self.native(&[TUNNEL]);
        } else if path.starts_with("crates/agent-tunnel-proto/") {
            // The browser client and, through its glue, the web app build on it.
            self.native(&[PROTO, TUNNEL]);
            self.steps.extend([Step::Wasm, Step::Web]);
        } else if path.starts_with("crates/agent-tunnel-wasm/") {
            self.steps.extend([Step::Style, Step::Wasm, Step::Web]);
        } else if ["web/", "e2e/", "fixtures/site/"]
            .iter()
            .any(|tree| path.starts_with(tree))
        {
            self.steps.insert(Step::Web);
        } else if path.starts_with("scripts/") {
            // The style scripts run on the Rust sources, so a change of one
            // runs it, and its tests.
            self.steps
                .extend([Step::Web, Step::Style, Step::StyleTests]);
        } else if !(top_level_prose
            || path.starts_with(".changeset/")
            || path.starts_with("docs/") && is_markdown(path))
        {
            self.full = true;
        }
    }

    fn native(&mut self, crates: &[&'static str]) {
        self.crates.extend(crates);
        self.steps.insert(Step::Style);
    }
}

fn is_markdown(path: &str) -> bool {
    Path::new(path).extension().is_some_and(|ext| ext == "md")
}

#[cfg(test)]
mod tests {
    use std::path::{Component, Path, PathBuf};
    use std::process::Command;

    use super::{PROTO, Plan, Step, TUNNEL};
    use crate::util::repo_root;

    fn plan(paths: &[&str]) -> Plan {
        Plan::of(
            &paths
                .iter()
                .map(|path| (*path).to_owned())
                .collect::<Vec<_>>(),
        )
    }

    #[test]
    fn a_web_edit_compiles_no_rust() {
        let got = plan(&["web/src/client/state.ts"]);
        assert!(
            got.runs(Step::Web) && !got.full && !got.runs(Step::Wasm) && !got.runs(Step::Style),
            "{got:?}"
        );
        assert!(got.crates.is_empty(), "{got:?}");
    }

    #[test]
    fn an_edit_of_the_native_crate_runs_no_web_test() {
        let got = plan(&["crates/agent-tunnel/src/path.rs"]);
        assert!(
            !got.runs(Step::Web) && !got.runs(Step::Wasm) && !got.full && got.runs(Step::Style),
            "{got:?}"
        );
        assert_eq!(got.crates.into_iter().collect::<Vec<_>>(), [TUNNEL]);
    }

    #[test]
    fn the_wire_crate_reaches_its_dependents_and_the_glue() {
        let got = plan(&["crates/agent-tunnel-proto/src/head.rs"]);
        assert!(got.runs(Step::Wasm) && got.runs(Step::Web), "{got:?}");
        assert_eq!(got.crates.into_iter().collect::<Vec<_>>(), [TUNNEL, PROTO]);
    }

    #[test]
    fn a_file_that_both_sides_read_selects_both() {
        for shared in [
            "crates/agent-tunnel/src/listing.css",
            "fixtures/listing-cases.json",
            "fixtures/encoding-cases.json",
        ] {
            let got = plan(&[shared]);
            assert!(
                got.runs(Step::Web) && got.crates.contains(TUNNEL),
                "{shared}: {got:?}"
            );
        }
    }

    #[test]
    fn a_path_that_no_rule_knows_selects_the_whole_gate() {
        for path in [
            "Cargo.lock",
            "tasks/src/ci.rs",
            "deny.toml",
            "crates/new/src/lib.rs",
            "a-new-folder/file",
        ] {
            assert!(plan(&[path]).full, "{path}");
        }
    }

    #[test]
    fn prose_selects_no_step_of_its_own() {
        let got = plan(&["README.md", "docs/pipe.md", ".changeset/a_change.md"]);
        assert_eq!(got, Plan::default());
    }

    #[test]
    fn the_manual_is_part_of_the_binary() {
        assert!(plan(&["docs/manual.txt"]).crates.contains(TUNNEL));
    }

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

    /// The files that a source reads from outside its folder: its quoted
    /// relative paths that go up.
    fn reads(file: &str) -> Vec<String> {
        let extension = Path::new(file).extension().unwrap_or_default();
        // A manifest path dependency is cargo's to follow, not a read.
        if !["rs", "ts", "tsx", "css"]
            .iter()
            .any(|one| extension == *one)
        {
            return Vec::new();
        }
        let folder = Path::new(file).parent().expect("a file has a folder");
        let text = std::fs::read_to_string(repo_root().join(file)).unwrap_or_default();
        text.lines()
            .filter(|line| extension != "rs" || line.contains("include_"))
            .flat_map(|line| line.split(['"', '\'']))
            .filter(|part| part.starts_with("../"))
            .map(|part| normalize(&folder.join(part)).to_string_lossy().into_owned())
            .collect()
    }

    /// Whether the plan of `target` runs the checks of `reader`.
    fn covers(reader: &str, target: &str) -> bool {
        let got = plan(&[target]);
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

    /// The hole that a path rule can have: a source reads a file of another
    /// folder, and an edit of that file does not select the reader.
    #[test]
    fn each_file_that_a_source_reads_from_outside_selects_its_reader() {
        let listed = Command::new("git")
            .args(["ls-files", "--", "crates", "web/src"])
            .current_dir(repo_root())
            .output()
            .expect("git lists the files");
        let mut count = 0;
        for file in String::from_utf8_lossy(&listed.stdout).lines() {
            for target in reads(file) {
                assert!(covers(file, &target), "{file} reads {target}");
                count += 1;
            }
        }
        assert!(count > 5, "the scan found only {count} reads");
    }
}
