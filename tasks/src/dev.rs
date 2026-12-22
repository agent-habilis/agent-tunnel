//! The whole workflow from this checkout: the web app and a provider built
//! here, its link on that web app. With `--tailnet`, the web app is on this
//! machine's tailnet name too, for a look from another machine. The run lives
//! in `scripts/dev.ts`; this builds first.

use xshell::{Shell, cmd};

use crate::util::{output, repo_root};
use crate::{TaskOutcome, web_wasm};

pub(crate) fn run(sh: &Shell, tailnet: bool, port: u16, args: &[String]) -> TaskOutcome {
    web_wasm::run(sh, false)?;
    crate::util::bun_workspace(sh)?;
    let _guard = sh.push_dir(repo_root());
    output::status("Building", "agent-tunnel");
    cmd!(sh, "cargo build -p agent-tunnel").quiet().run()?;
    let port = port.to_string();
    let tailnet: &[&str] = if tailnet { &["--tailnet"] } else { &[] };
    let rest: Vec<&str> = if args.is_empty() {
        vec![]
    } else {
        std::iter::once("--")
            .chain(args.iter().map(String::as_str))
            .collect()
    };
    cmd!(
        sh,
        "bun scripts/dev.ts {tailnet...} --port {port} {rest...}"
    )
    .run()?;
    Ok(())
}
