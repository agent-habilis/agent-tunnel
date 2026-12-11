use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::util::output;

pub(crate) fn run(sh: &Shell, release: bool) -> TaskOutcome {
    let profile = if release { "release" } else { "debug" };
    output::status("Building", &format!("agent-tunnel ({profile})"));
    let flags: &[&str] = if release { &["--release"] } else { &[] };
    cmd!(sh, "cargo build -p agent-tunnel {flags...}")
        .quiet()
        .run()?;
    output::status("Built", &format!("target/{profile}/agent-tunnel"));
    Ok(())
}
