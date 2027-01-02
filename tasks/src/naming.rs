//! File and directory naming: snake_case inside a crate, kebab-case everywhere
//! else.
//!
//! Rust needs its own separator because a module file name *is* the module
//! name — `mod site_path;` only ever finds `site_path.rs`, and spelling it
//! `site-path.rs` costs a `#[path]` attribute on every declaration.
//!
//! Only tracked files are checked, so generated trees the rule cannot reach
//! (`target/`, `crates/agent-tunnel-wasm/dist/`, `node_modules/`) are out of
//! scope by construction rather than by an exclusion list.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;

use xshell::Shell;

use crate::TaskOutcome;
use crate::util::{git, repo_root};

/// Names the ecosystem picks for us, allowed in both zones.
///
/// `Cargo.toml`/`Cargo.lock` are cargo's own spelling, and `Dockerfile` is
/// what `docker build .` reads with no `-f`. `README.md`, `LICENSE`,
/// `CLAUDE.md` and `AGENTS.md` are the names tools look for, and knope writes
/// the release notes to `CHANGELOG.md`. Icon Composer keeps the layers of an
/// `.icon` in `Assets`.
const ALLOWED: &[&str] = &[
    "AGENTS.md",
    "Assets",
    "CHANGELOG.md",
    "CLAUDE.md",
    "Cargo.lock",
    "Cargo.toml",
    "Dockerfile",
    "LICENSE",
    "README.md",
];

/// Trees whose names nobody picks. The sample site serves `café.txt` and
/// `name with spaces.txt` to test percent-encoding, and `knope
/// document-change` names a change file from its summary, in snake_case; the
/// next release deletes it.
const EXEMPT: &[&str] = &["fixtures/site/files/", ".changeset/"];

#[derive(Clone, Copy, PartialEq, Eq)]
enum Zone {
    Kebab,
    Snake,
}

impl Zone {
    const fn separator(self) -> char {
        match self {
            Self::Kebab => '-',
            Self::Snake => '_',
        }
    }

    const fn describe(self) -> &'static str {
        match self {
            Self::Kebab => "kebab-case (lowercase and dashes)",
            Self::Snake => "snake_case (lowercase and underscores, inside a crate)",
        }
    }
}

pub(crate) fn run(sh: &Shell) -> TaskOutcome {
    // `cargo task` runs from wherever it was invoked, and `git ls-files` from a
    // subdirectory lists only that subtree.
    let _guard = sh.push_dir(repo_root());

    let files = tracked_files(sh)?;
    let roots = crate_roots(&files, sh);

    // Keyed by path so a bad directory is reported once rather than once per
    // file beneath it; `BTreeMap` also sorts the report for free.
    let mut offenders = BTreeMap::new();
    for file in files
        .iter()
        .filter(|file| !EXEMPT.iter().any(|tree| file.starts_with(tree)))
    {
        let components: Vec<_> = file.split('/').collect();
        for end in 1..=components.len() {
            let prefix = components[..end].join("/");
            let zone = zone_of(&components[..end], &roots);
            if !is_valid(components[end - 1], zone) {
                offenders.insert(prefix, (components[end - 1], zone));
            }
        }
    }

    if offenders.is_empty() {
        return Ok(());
    }

    let mut report = format!("{} paths break the naming rule:\n", offenders.len());
    for (path, (name, zone)) in &offenders {
        let _ = write!(
            report,
            "\n  {path}\n    want {} — suggested: {}",
            zone.describe(),
            suggest(name, *zone),
        );
    }
    Err(report.into())
}

/// Tracked files only. `--others` would pull in `.DS_Store`, which this repo's
/// `.gitignore` does not cover — it is excluded by a *global* ignore file on
/// some machines and nothing on others, so the gate's verdict would depend on
/// whose checkout it ran in.
///
/// `-z` because `git ls-files` shell-quotes any path it considers unusual,
/// which would then fail the check on the quotes it added itself.
pub(crate) fn tracked_files(sh: &Shell) -> Result<Vec<String>, xshell::Error> {
    let listing = git(sh).args(["ls-files", "-z"]).quiet().read()?;
    Ok(listing
        .split('\0')
        .filter(|path| !path.is_empty())
        .map(str::to_owned)
        .collect())
}

/// Directories holding a `Cargo.toml` with a `[package]` section.
///
/// The `[package]` part is the whole point: the repo root's manifest is a
/// *virtual* workspace one, so keying on the file alone would put every path in
/// the repo inside a crate and demand snake_case of `web/` and
/// `e2e/`. Scanning for the section header rather than parsing
/// the TOML is a heuristic, but the only thing it has to tell apart is a
/// virtual manifest from a real one.
///
/// Derived rather than hardcoded so a new crate is covered the day it lands.
fn crate_roots(files: &[String], sh: &Shell) -> BTreeSet<String> {
    files
        .iter()
        .filter(|file| file.ends_with("Cargo.toml"))
        .filter(|file| {
            sh.read_file(file)
                .is_ok_and(|text| text.lines().any(|line| line.trim() == "[package]"))
        })
        .map(|file| {
            file.trim_end_matches("Cargo.toml")
                .trim_end_matches('/')
                .to_owned()
        })
        .collect()
}

/// The zone the last component of `prefix` belongs to.
///
/// A crate root's own name is a package name, so it stays kebab
/// (`crates/agent-tunnel-proto/`); only what lives *under* it is Rust module
/// naming. Ancestors of a crate root stay kebab for the same reason, which is
/// what keeps a future `crates/agent-tunnel/fuzz/` sub-crate working.
fn zone_of(prefix: &[&str], roots: &BTreeSet<String>) -> Zone {
    let path = prefix.join("/");
    if roots.contains(&path)
        || roots
            .iter()
            .any(|root| root.starts_with(&format!("{path}/")))
    {
        return Zone::Kebab;
    }
    let inside_crate = roots
        .iter()
        .any(|root| !root.is_empty() && path.starts_with(&format!("{root}/")));
    if inside_crate {
        Zone::Snake
    } else {
        Zone::Kebab
    }
}

/// The zone's convention, or a name from [`ALLOWED`].
fn is_valid(name: &str, zone: Zone) -> bool {
    ALLOWED.contains(&name) || is_conventional(name, zone)
}

/// Leading dots are stripped once so `.gitignore` and `.cargo` pass while
/// `..odd` still fails. Doubled and trailing separators are deliberately not
/// rejected: more surface, and nothing in the tree does it.
///
/// Rejecting every uppercase letter is what catches PascalCase and camelCase;
/// rejecting the *other* zone's separator is what keeps the two conventions
/// from bleeding into each other.
fn is_conventional(name: &str, zone: Zone) -> bool {
    let name = name.strip_prefix('.').unwrap_or(name);
    let Some(first) = name.chars().next() else {
        return false;
    };
    if !first.is_ascii_lowercase() && !first.is_ascii_digit() {
        return false;
    }
    name.chars().all(|char| {
        char.is_ascii_lowercase()
            || char.is_ascii_digit()
            || char == '.'
            || char == zone.separator()
    })
}

/// A copy-pasteable replacement, so a failing gate reads as a rename list
/// rather than a complaint. Splits on camel/Pascal boundaries and on the wrong
/// separator, keeping the extension intact: `SlotGrid` becomes `slot-grid`,
/// `Badge.test.tsx` becomes `badge.test.tsx`.
fn suggest(name: &str, zone: Zone) -> String {
    let (stem, extension) = name
        .split_once('.')
        .map_or((name, ""), |(stem, rest)| (stem, rest));
    let mut out = String::new();
    for (index, char) in stem.char_indices() {
        if char == '-' || char == '_' {
            out.push(zone.separator());
            continue;
        }
        // A boundary is a capital that follows a lowercase or digit, so
        // `SlotGrid` splits once and an acronym like `HTTPServer` splits only
        // before `Server`.
        let previous = stem[..index].chars().next_back();
        let starts_word = char.is_ascii_uppercase()
            && previous.is_some_and(|previous| {
                previous.is_ascii_lowercase()
                    || previous.is_ascii_digit()
                    || stem[index + char.len_utf8()..]
                        .chars()
                        .next()
                        .is_some_and(|next| next.is_ascii_lowercase())
            });
        if starts_word && !out.is_empty() {
            out.push(zone.separator());
        }
        out.extend(char.to_lowercase());
    }
    if extension.is_empty() {
        out
    } else {
        format!("{out}.{extension}")
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::{Zone, is_valid, suggest, zone_of};

    fn roots() -> BTreeSet<String> {
        ["crates/agent-tunnel", "tasks"]
            .into_iter()
            .map(str::to_owned)
            .collect()
    }

    fn zone(path: &str) -> Zone {
        let components: Vec<_> = path.split('/').collect();
        zone_of(&components, &roots())
    }

    #[test]
    fn crate_roots_and_their_ancestors_stay_kebab() {
        assert!(zone("crates") == Zone::Kebab);
        assert!(zone("crates/agent-tunnel") == Zone::Kebab);
        assert!(zone("tasks") == Zone::Kebab);
    }

    #[test]
    fn paths_under_a_crate_root_are_snake() {
        assert!(zone("crates/agent-tunnel/src") == Zone::Snake);
        assert!(zone("crates/agent-tunnel/src/site_path.rs") == Zone::Snake);
        assert!(zone("tasks/src/web_wasm.rs") == Zone::Snake);
    }

    #[test]
    fn everything_outside_a_crate_is_kebab() {
        assert!(zone("e2e/scenarios/01-folder-renders.ts") == Zone::Kebab);
        assert!(zone("scripts/build-wasm.ts") == Zone::Kebab);
    }

    #[test]
    fn each_zone_rejects_the_other_separator() {
        assert!(is_valid("site_path.rs", Zone::Snake));
        assert!(!is_valid("site-path.rs", Zone::Snake));
        assert!(is_valid("peer-card", Zone::Kebab));
        assert!(!is_valid("peer_card", Zone::Kebab));
    }

    #[test]
    fn uppercase_is_rejected_in_both_zones() {
        assert!(!is_valid("TechInfo", Zone::Kebab));
        assert!(!is_valid("peerCard", Zone::Kebab));
        assert!(!is_valid("SitePath.rs", Zone::Snake));
    }

    #[test]
    fn dotfiles_and_ecosystem_names_pass() {
        assert!(is_valid(".gitignore", Zone::Kebab));
        assert!(is_valid(".cargo", Zone::Kebab));
        assert!(is_valid("Cargo.toml", Zone::Snake));
        assert!(is_valid("README.md", Zone::Snake));
        assert!(is_valid("Dockerfile", Zone::Kebab));
        assert!(is_valid("Assets", Zone::Kebab));
        assert!(!is_valid("..odd", Zone::Kebab));
    }

    #[test]
    fn suggestions_are_copy_pasteable() {
        assert_eq!(suggest("SlotGrid", Zone::Kebab), "slot-grid");
        assert_eq!(suggest("peerCard", Zone::Kebab), "peer-card");
        assert_eq!(suggest("Badge.test.tsx", Zone::Kebab), "badge.test.tsx");
        assert_eq!(suggest("SitePath.rs", Zone::Snake), "site_path.rs");
        assert_eq!(suggest("HTTPServer", Zone::Kebab), "http-server");
    }

    #[test]
    fn the_listing_is_of_this_repository() {
        let sh = xshell::Shell::new().expect("a shell");
        let _guard = sh.push_dir(crate::util::repo_root());
        assert!(super::tracked_files(&sh).expect("git answers").len() > 50);
    }
}
