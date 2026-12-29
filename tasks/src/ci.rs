use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::plan::{Plan, Step};
use crate::util::{has_bun, output};

/// The gate, cheapest step first: a misnamed file should not be reported
/// after a multi-minute clippy. A plan narrower than the full one skips the
/// steps that the diff cannot change the result of.
pub(crate) fn run(sh: &Shell, plan: &Plan) -> TaskOutcome {
    output::status("Checking", "file and directory names");
    crate::naming::run(sh)?;

    output::status("Checking", "script languages");
    crate::script_language::run(sh)?;

    let bun = has_bun(sh);
    if !bun {
        output::skip(
            "the style rules, the Bun format check and the web app (bun is not installed)",
        );
    }
    if bun && (plan.runs(Step::Style) || plan.runs(Step::StyleTests)) {
        output::status("Checking", "style rules without a lint");
        let tests = plan.runs(Step::StyleTests);
        crate::style::run(sh, tests, plan.runs(Step::Style))?;
    }
    // The web step checks the formatting itself. `bun fmt` reads Markdown and
    // JSON too, so any edit can break it.
    if bun && !plan.runs(Step::Web) {
        output::status("Checking", "Bun formatting");
        crate::web::fmt_check(sh)?;
    }

    let native = plan.full || !plan.crates.is_empty();
    if native || plan.runs(Step::Wasm) {
        output::status("Checking", "formatting");
        crate::fmt::check(sh)?;

        crate::lint::run(sh, plan)?;
    }

    if native {
        let packages = plan.cargo_packages();
        let packages_to_test = &packages;
        output::status("Running", "tests");
        cmd!(sh, "cargo test {packages_to_test...}").quiet().run()?;

        output::status("Checking", "doc links");
        crate::doc::run(sh, &packages)?;
    }

    // A lockfile or `deny.toml` selects the full plan. A new advisory is not
    // part of a diff: the full gate finds it.
    if plan.full {
        output::status("Checking", "advisories");
        crate::audit::run(sh)?;
    }

    if bun && plan.runs(Step::Web) {
        crate::web::run(sh)?;
    }

    if plan.full {
        crate::util::sweep_stale_artifacts(sh);
    }
    Ok(())
}
