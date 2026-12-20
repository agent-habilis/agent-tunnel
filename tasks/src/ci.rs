use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::util::{has_bun, output};

/// The gate, cheapest step first: a misnamed file should not be reported
/// after a multi-minute clippy.
pub(crate) fn run(sh: &Shell) -> TaskOutcome {
    output::status("Checking", "file and directory names");
    crate::naming::run(sh)?;

    output::status("Checking", "script languages");
    crate::script_language::run(sh)?;

    if has_bun(sh) {
        output::status("Checking", "style rules without a lint");
        crate::style::run(sh)?;
    } else {
        output::skip("the style rules (bun is not installed)");
    }

    output::status("Checking", "formatting");
    crate::fmt::check(sh)?;

    crate::lint::run(sh)?;

    output::status("Running", "tests");
    cmd!(sh, "cargo test --workspace").quiet().run()?;

    output::status("Checking", "doc links");
    crate::doc::run(sh)?;

    output::status("Checking", "advisories");
    crate::audit::run(sh)?;

    if has_bun(sh) {
        crate::web::run(sh)?;
    } else {
        output::skip("the web app (bun is not installed)");
    }

    crate::util::sweep_stale_artifacts(sh);
    Ok(())
}
