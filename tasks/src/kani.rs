//! `cargo task kani`: the Kani proofs of the crates that carry them.
//!
//! Not part of `cargo task ci`: the gate must work on a machine with no CBMC,
//! and the CI workflow has its own `kani` job. Kani exits 0 for a cover that
//! no execution reaches, and for a proof module that did not compile in, so
//! the task reads the output for both.

use std::fs;
use std::io::{BufRead as _, BufReader};
use std::process::{Command, Stdio};

use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::util::{output, repo_root};

/// The crates with a `#[cfg(kani)] mod proofs;`, and where that module is.
/// Both go in 1 `cargo kani` call, so the harnesses share 1 build.
const PROOF_CRATES: &[(&str, &str)] = &[
    (
        "agent-tunnel-proto",
        "crates/agent-tunnel-proto/src/proofs.rs",
    ),
    ("agent-tunnel", "crates/agent-tunnel/src/proofs.rs"),
];

/// How to get `cargo kani`, printed when the subcommand is missing. The
/// version pins the nightly of `rust-toolchain.toml`.
const INSTALL: &str = "cargo install --locked kani-verifier --version 0.68.0 && cargo kani setup";

/// Run every proof, with `extra` passed to `cargo kani` as it is (for
/// example `--harness <name>`).
pub(crate) fn run(sh: &Shell, extra: &[String]) -> TaskOutcome {
    if cmd!(sh, "cargo kani --version")
        .quiet()
        .ignore_stdout()
        .ignore_stderr()
        .run()
        .is_err()
    {
        return Err(format!("cargo kani is not installed; run: {INSTALL}").into());
    }
    output::status("Proving", "agent-tunnel-proto, agent-tunnel");
    let mut command = Command::new("cargo");
    command.current_dir(repo_root()).arg("kani");
    for (krate, _) in PROOF_CRATES {
        command.args(["-p", krate]);
    }
    let mut child = command.args(extra).stdout(Stdio::piped()).spawn()?;
    let mut printed = String::new();
    if let Some(stdout) = child.stdout.take() {
        for line in BufReader::new(stdout).lines() {
            let line = line?;
            println!("{line}");
            printed.push_str(&line);
            printed.push('\n');
        }
    }
    let status = child.wait()?;
    if !status.success() {
        return Err(format!("cargo kani failed: {status}").into());
    }
    let expected = if extra.iter().any(|arg| arg.starts_with("--harness")) {
        None
    } else {
        Some(expected_harnesses()?)
    };
    let findings = findings(&printed, expected);
    if findings.is_empty() {
        return Ok(());
    }
    for finding in &findings {
        output::error(finding);
    }
    Err(format!(
        "{} finding(s) in a run that Kani called a success",
        findings.len()
    )
    .into())
}

/// The number of `#[kani::proof]` harnesses in the proof modules.
fn expected_harnesses() -> Result<usize, Box<dyn std::error::Error>> {
    let mut total = 0;
    for (_, path) in PROOF_CRATES {
        let text = fs::read_to_string(repo_root().join(path))?;
        total += text.matches("#[kani::proof]").count();
    }
    Ok(total)
}

/// What a successful run of Kani still gets wrong: a cover that no execution
/// reaches, and fewer harnesses verified than the proof modules hold.
fn findings(printed: &str, expected: Option<usize>) -> Vec<String> {
    let mut findings = Vec::new();
    let mut harness = "";
    let mut verified = 0;
    for line in printed.lines() {
        if let Some(name) = line.strip_prefix("Checking harness ") {
            harness = name.trim_end_matches("...");
        }
        if line == "VERIFICATION:- SUCCESSFUL" {
            verified += 1;
        }
        if let Some((satisfied, total)) = covers(line)
            && satisfied != total
        {
            findings.push(format!(
                "{harness}: {satisfied} of {total} covers reached; a cover that no execution reaches proves nothing"
            ));
        }
    }
    if let Some(expected) = expected
        && verified != expected
    {
        findings.push(format!(
            "{verified} harness(es) verified, the proof modules hold {expected}"
        ));
    }
    findings
}

/// `(satisfied, total)` from a line `** 2 of 3 cover properties satisfied`.
fn covers(line: &str) -> Option<(usize, usize)> {
    let counts = line
        .trim()
        .strip_prefix("** ")?
        .strip_suffix(" cover properties satisfied")?;
    let (satisfied, total) = counts.split_once(" of ")?;
    Some((satisfied.parse().ok()?, total.parse().ok()?))
}

#[cfg(test)]
mod tests {
    use super::{covers, findings};

    const RUN: &str = "Checking harness proofs::a...\n ** 2 of 2 cover properties satisfied\nVERIFICATION:- SUCCESSFUL\nChecking harness proofs::b...\n ** 1 of 2 cover properties satisfied\nVERIFICATION:- SUCCESSFUL\n";

    #[test]
    fn the_cover_line_reads_as_its_2_counts() {
        assert_eq!(
            covers(" ** 1 of 3 cover properties satisfied"),
            Some((1, 3)),
            "the counts of Kani's summary line"
        );
        assert_eq!(
            covers("VERIFICATION:- SUCCESSFUL"),
            None,
            "any other line has none"
        );
    }

    #[test]
    fn an_unreached_cover_and_a_missing_harness_are_findings() {
        let found = findings(RUN, Some(3));
        assert_eq!(found.len(), 2, "{found:?}");
        assert!(
            found[0].starts_with("proofs::b: 1 of 2"),
            "the harness is named: {found:?}"
        );
        assert!(found[1].starts_with("2 harness(es) verified"), "{found:?}");
    }

    #[test]
    fn a_filtered_run_is_not_counted() {
        let run = "Checking harness proofs::a...\n ** 1 of 1 cover properties satisfied\nVERIFICATION:- SUCCESSFUL\n";
        assert!(
            findings(run, None).is_empty(),
            "a --harness run checks only its covers"
        );
    }
}
