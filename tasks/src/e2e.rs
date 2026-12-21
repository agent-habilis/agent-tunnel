//! The end-to-end suite in `e2e/`: real providers, the real web app and
//! headless Chrome. Not in the gate: it needs Chrome and public relays, so it
//! runs as a CI workflow of its own (`.github/workflows/e2e.yml`).

use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::util::{output, repo_root};

/// Where `--remote` puts the checkout on the host, and builds the provider.
const REMOTE_DIR: &str = "Developer/agent-habilis/agent-tunnel";

/// `args` go to `e2e/run.ts`: scenario names or prefixes, `list`, `all`,
/// `--keep`, `--verbose`, `--no-build`. None means `all`.
///
/// `--remote <ssh host>` runs every provider on that host, any machine that
/// ssh reaches (a tailnet name, for one): the checkout goes there with rsync,
/// the provider builds there, and the run sets `E2E_REMOTE`.
pub(crate) fn run(sh: &Shell, args: &[String]) -> TaskOutcome {
    let (remote, args) = split_remote(args)?;
    // The run starts `web/server.ts`, which imports the web dependencies.
    crate::web::install(sh)?;
    let _guard = sh.push_dir(repo_root().join("e2e"));
    if !sh.path_exists("node_modules") {
        output::status("Installing", "e2e dependencies");
        cmd!(sh, "bun install --frozen-lockfile").quiet().run()?;
    }
    output::status("Checking", "e2e types");
    cmd!(sh, "bun run check").quiet().run()?;
    let args = if args.is_empty() {
        vec!["all".to_owned()]
    } else {
        args
    };
    let mut run = cmd!(sh, "bun run.ts {args...}");
    if let Some(host) = remote {
        prepare_remote(sh, &host)?;
        run = run.env("E2E_REMOTE", &host).env(
            "E2E_REMOTE_BINARY",
            format!("~/{REMOTE_DIR}/target/debug/agent-tunnel"),
        );
    }
    run.run()?;
    Ok(())
}

/// Take `--remote <host>` out of `args`.
fn split_remote(args: &[String]) -> Result<(Option<String>, Vec<String>), String> {
    let mut remote = None;
    let mut rest = Vec::new();
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        if arg == "--remote" {
            let host = iter.next().ok_or("--remote needs an ssh host")?;
            remote = Some(host.clone());
        } else if let Some(host) = arg.strip_prefix("--remote=") {
            remote = Some(host.to_owned());
        } else {
            rest.push(arg.clone());
        }
    }
    Ok((remote, rest))
}

/// Mirror this checkout to the host, and build the provider there, so the
/// remote provider runs the code under test.
fn prepare_remote(sh: &Shell, host: &str) -> TaskOutcome {
    output::status("Syncing", &format!("the checkout to {host}:~/{REMOTE_DIR}"));
    let root = format!("{}/", repo_root().display());
    let target = format!("{host}:{REMOTE_DIR}/");
    cmd!(sh, "ssh -o BatchMode=yes {host} mkdir -p {REMOTE_DIR}")
        .quiet()
        .run()?;
    cmd!(
        sh,
        "rsync -a --delete --exclude=/target --exclude=node_modules --exclude=/e2e/logs --exclude=/.tools --exclude=/crates/agent-tunnel-wasm/target {root} {target}"
    )
    .quiet()
    .run()?;
    output::status("Building", &format!("the provider on {host}"));
    // A login shell: a plain ssh command does not have `~/.cargo/bin` on PATH.
    // ssh joins its arguments into 1 remote command line: quote it whole.
    let build = format!("bash -lc 'cd {REMOTE_DIR} && cargo build -p agent-tunnel'");
    cmd!(sh, "ssh -o BatchMode=yes {host} {build}").run()?;
    Ok(())
}
