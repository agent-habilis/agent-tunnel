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
}

impl Step {
    const fn name(self) -> &'static str {
        match self {
            Self::Wasm => "the browser client",
            Self::Web => "the web app",
            Self::Style => "the style rules",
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

    /// Only a file that no other part can read as data gets a narrow run: a
    /// Rust source of a crate, the code and images of the web app and e2e, and
    /// prose. `guard.rs` checks that no part reads one of another.
    fn add(&mut self, path: &str) {
        let extension = Path::new(path)
            .extension()
            .and_then(|one| one.to_str())
            .unwrap_or_default();
        let parts: Vec<&str> = path.split('/').collect();
        match (parts.as_slice(), extension) {
            (["crates", "agent-tunnel", ..], "rs") => self.native(&[TUNNEL]),
            // The browser client and, through its glue, the web app build on it.
            (["crates", "agent-tunnel-proto", ..], "rs") => {
                self.native(&[PROTO, TUNNEL]);
                self.steps.extend([Step::Wasm, Step::Web]);
            }
            (["crates", "agent-tunnel-wasm", ..], "rs") => {
                self.steps.extend([Step::Style, Step::Wasm, Step::Web]);
            }
            (
                ["web" | "e2e", ..],
                "ts" | "tsx" | "css" | "html" | "svg" | "png" | "jpg" | "jpeg" | "gif" | "webp"
                | "ico" | "avif",
            ) => {
                self.steps.insert(Step::Web);
            }
            ([_] | ["docs" | ".changeset", ..], "md") => {}
            _ => self.full = true,
        }
    }

    fn native(&mut self, crates: &[&'static str]) {
        self.crates.extend(crates);
        self.steps.insert(Step::Style);
    }
}

#[cfg(test)]
mod tests {
    use super::{PROTO, Plan, Step, TUNNEL};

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
    fn a_path_that_no_rule_knows_selects_the_whole_gate() {
        for path in [
            "Cargo.lock",
            "tasks/src/ci.rs",
            "deny.toml",
            "crates/new/src/lib.rs",
            "a-new-folder/file",
            "Cargo.toml",
            "Dockerfile",
            ".github/x.yml",
            "scripts/x.ts",
            ".changeset/config.json",
            "crates/agent-tunnel-wasm/Cargo.lock",
            "crates/agent-tunnel/Cargo.toml",
        ] {
            assert!(plan(&[path]).full, "{path}");
        }
    }

    #[test]
    fn a_file_that_another_part_can_read_selects_the_whole_gate() {
        for path in [
            "crates/agent-tunnel/src/listing.css",
            "crates/agent-tunnel-wasm/clippy.toml",
            "fixtures/site/index.html",
            "docs/manual.txt",
            "scripts/tools.ts",
            "web/package.json",
            "e2e/README.md",
        ] {
            assert!(plan(&[path]).full, "{path}");
        }
    }

    #[test]
    fn the_browser_client_reaches_the_glue_and_no_native_crate() {
        let got = plan(&["crates/agent-tunnel-wasm/src/x.rs"]);
        assert!(
            got.runs(Step::Wasm) && got.runs(Step::Web) && got.runs(Step::Style),
            "{got:?}"
        );
        assert!(!got.full && got.crates.is_empty(), "{got:?}");
    }

    #[test]
    fn an_e2e_source_and_an_image_select_the_web_app_only() {
        for path in ["e2e/run.ts", "web/src/static/icons/a.svg"] {
            let got = plan(&[path]);
            assert!(got.runs(Step::Web) && !got.full, "{path}: {got:?}");
            assert!(!got.runs(Step::Wasm) && !got.runs(Step::Style), "{path}");
        }
    }

    #[test]
    fn prose_selects_no_step_of_its_own() {
        let got = plan(&["README.md", "docs/pipe.md", ".changeset/a_change.md"]);
        assert_eq!(got, Plan::default());
    }
}
