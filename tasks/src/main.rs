//! `cargo task`: the build, the checks and the gate of this repository.

use std::path::PathBuf;
use std::process::ExitCode;

use clap::{Parser, Subcommand};
use xshell::Shell;

use crate::plan::Plan;
use crate::util::Claim;

mod audit;
mod build;
mod changed;
mod ci;
mod clean;
mod coverage;
mod dev;
mod doc;
mod e2e;
mod fmt;
mod guard;
mod install;
mod kani;
mod lint;
mod naming;
mod plain_env;
mod plan;
mod release;
mod run;
mod script_language;
mod style;
mod test;
mod util;
mod warm;
mod web;
mod web_wasm;

/// Task result; any `Err` is printed and turns into a non-zero exit.
pub(crate) type TaskOutcome = Result<(), Box<dyn std::error::Error>>;

/// Project task runner. Run `cargo task <task>`.
#[derive(Parser)]
#[command(bin_name = "cargo task")]
struct Cli {
    #[command(subcommand)]
    task: Task,
}

/// Variant doc comments *are* the `--help` text, so there is no separate
/// usage block to drift. clap kebab-cases the names.
#[derive(Subcommand)]
enum Task {
    /// Run the Rust tests.
    Test,
    /// Run the CI gate: names, script languages, style rules, fmt --check, clippy (native and wasm32), tests,
    /// doc links, advisories, and the web app's typecheck and tests.
    Ci {
        /// Only the steps that the diff against `origin/main` can change the
        /// result of.
        #[arg(long)]
        changed: bool,
    },
    /// Format source files.
    Fmt,
    /// Run clippy lints, native and wasm32.
    Lint,
    /// Check that rustdoc links resolve.
    Doc,
    /// Check both lockfiles against the RustSec advisories.
    Audit,
    /// Check file and directory names: snake_case inside a crate, kebab-case
    /// everywhere else.
    Naming,
    /// Check that every script is TypeScript: no shell, Python or JavaScript.
    ScriptLanguage,
    /// Check the style rules that no lint checks (`scripts/`, run with bun).
    Style,
    /// Run the Kani proofs (needs `cargo kani`; not in the gate). Extra args go
    /// to `cargo kani` (e.g. `cargo task kani --harness any_time_gives_a_real_date`).
    Kani {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Typecheck and test the web app (`web/`).
    Web,
    /// Build the browser client into `crates/agent-tunnel-wasm/dist/`.
    WebWasm {
        /// The dev profile: faster to compile, larger to load.
        #[arg(long)]
        debug: bool,
    },
    /// Serve the web app and share a folder with the provider built here.
    /// Extra args go to `agent-tunnel` (default: `folder fixtures/site`).
    Dev {
        /// Also serve the web app on this machine's tailnet name, over HTTPS,
        /// for a look from another machine of the tailnet.
        #[arg(long)]
        tailnet: bool,
        /// The local port of the web app, and its HTTPS port on the tailnet.
        #[arg(long, default_value_t = 3000)]
        port: u16,
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Run the end-to-end suite in `e2e/` (real providers, headless Chrome).
    /// Extra args go to `e2e/run.ts` (e.g. `cargo task e2e folder-reload`).
    /// `--remote <ssh host>` runs the providers on another machine.
    E2e {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Build the `agent-tunnel` binary.
    Build {
        /// Optimized release build (default: debug).
        #[arg(long)]
        release: bool,
    },
    /// Build the release binary.
    Release,
    /// Run the binary (`cargo run`). Extra args go to `agent-tunnel`
    /// (e.g. `cargo task run folder ./site`).
    Run {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Install the binary.
    Install,
    /// Run tests with coverage.
    Coverage,
    /// Remove build artifacts.
    Clean,
    /// Give another checkout the dependencies that this one built: it copies the
    /// target folders and removes the crates of this repository from the copies.
    Warm {
        /// The checkout to warm. It has no target folder yet.
        checkout: PathBuf,
    },
}

fn main() -> ExitCode {
    if let Err(error) = plain_env::restart() {
        util::output::error(&format!(
            "cannot restart without cargo's variables: {error}"
        ));
        return ExitCode::FAILURE;
    }
    let cli = Cli::parse();
    let sh = match Shell::new() {
        Ok(sh) => sh,
        Err(error) => {
            util::output::error(&error.to_string());
            return ExitCode::FAILURE;
        }
    };

    let claim = match cli.task {
        Task::Test | Task::Ci { .. } => Some(Claim::CleanFirst),
        // These need files of the target folder while cargo holds no lock of its own: a program
        // that runs, or the output of 1 cargo call that the next step reads.
        Task::Coverage
        | Task::Dev { .. }
        | Task::E2e { .. }
        | Task::Run { .. }
        | Task::Lint
        | Task::Doc
        | Task::Kani { .. }
        | Task::Web
        | Task::WebWasm { .. }
        | Task::Build { .. }
        | Task::Release
        | Task::Install => Some(Claim::Keep),
        Task::Fmt
        | Task::Audit
        | Task::Naming
        | Task::ScriptLanguage
        | Task::Style
        | Task::Clean
        // It takes the lock for itself.
        | Task::Warm { .. } => None,
    };
    let _target = claim.and_then(|claim| util::claim_target(&sh, claim));

    let outcome = match cli.task {
        Task::Test => test::run(&sh),
        Task::Ci { changed: false } => ci::run(&sh, &Plan::full()),
        Task::Ci { changed: true } => changed::plan(&sh).and_then(|plan| ci::run(&sh, &plan)),
        Task::Fmt => fmt::run(&sh),
        Task::Lint => lint::run(&sh, &Plan::full()),
        Task::Doc => doc::run(&sh, &Plan::full().cargo_packages()),
        Task::Audit => audit::run(&sh),
        Task::Naming => naming::run(&sh),
        Task::ScriptLanguage => script_language::run(&sh),
        Task::Style => style::run(&sh, true, true),
        Task::Kani { args } => kani::run(&sh, &args),
        Task::Web => web::run(&sh),
        Task::WebWasm { debug } => web_wasm::run(&sh, debug),
        Task::Dev {
            tailnet,
            port,
            args,
        } => dev::run(&sh, tailnet, port, &args),
        Task::E2e { args } => e2e::run(&sh, &args),
        Task::Build { release } => build::run(&sh, release),
        Task::Release => release::run(&sh),
        Task::Run { args } => run::run(&sh, &args),
        Task::Install => install::run(&sh),
        Task::Coverage => coverage::run(&sh),
        Task::Clean => clean::run(&sh),
        Task::Warm { checkout } => warm::run(&sh, &checkout),
    };

    match outcome {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            util::output::error(&error.to_string());
            ExitCode::FAILURE
        }
    }
}
