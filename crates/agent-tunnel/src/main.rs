//! The `agent-tunnel` command: share a folder or a local port, and print
//! the link. `mcp` serves the same to agent apps over MCP.

mod man;
mod mcp;
mod pipe_command;

use std::io;
use std::path::PathBuf;
use std::time::Duration;

use agent_tunnel::origin::Origin;
use agent_tunnel::provider::{Provider, ProviderOpts, Reach};
use agent_tunnel::site::Site;
use agent_tunnel::target::Target;
use agent_tunnel::upstream::Upstream;
use agent_tunnel::watcher::Watcher;
use agent_tunnel_proto::{Change, relay_ladder};
use anyhow::{Context as _, Result};
use clap::{Args, Parser, Subcommand};
use habilis_network_iroh_webrtc_transport::IceConfig;
use habilis_network_iroh_webrtc_transport::iroh_base::RelayUrl;
use tokio::sync::broadcast::Sender;

#[derive(Debug, Parser)]
#[command(
    version,
    about = "Share a folder or a local port with browsers, peer to peer"
)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Debug, Subcommand)]
enum Command {
    /// Share a folder of static files, and print the link to open it. An
    /// edit on disk reloads the open pages.
    Folder {
        /// The folder to share.
        dir: PathBuf,
        /// Do not reload the open pages when a file changes.
        #[arg(long)]
        no_watch: bool,
        #[command(flatten)]
        share: ShareArgs,
    },
    /// Share a local HTTP server, and print the link to open it.
    Port {
        /// `[host:]port`, as in `docker run -p`: `3000`, `127.0.0.1:3000`,
        /// `box.lan:8080`, `[::1]:3000`. The host defaults to `localhost`.
        target: Target,
        #[command(flatten)]
        share: ShareArgs,
    },
    /// Pipe bytes between 2 machines: a command on one, a command on the other.
    #[command(subcommand)]
    Pipe(pipe_command::PipeCommand),
    /// Print the manual: every command, the exit statuses, and recipes for
    /// agents.
    Man,
    /// Serve MCP on stdio, for an agent app to share a folder or a port and
    /// get its link.
    Mcp {
        /// The web app that opens the links.
        #[arg(long, default_value = "https://agent-tunnel.net")]
        web_url: String,
        /// Let `share_port` reach other machines (`box.lan:8080`). Off, it
        /// shares servers on this machine only, so an agent cannot publish
        /// a router's or a cloud's admin page.
        #[arg(long)]
        any_host: bool,
    },
}

#[derive(Debug, Args)]
struct ShareArgs {
    /// The relay to meet browsers on. Default: the relay ladder.
    #[arg(long)]
    relay: Option<RelayUrl>,
    /// The web app that opens the link. For a local web server:
    /// `--web-url http://localhost:3000`.
    #[arg(long, default_value = "https://agent-tunnel.net")]
    web_url: String,
    /// Gather host ICE candidates only. For a machine with no internet.
    #[arg(long)]
    host_ice: bool,
}

const CENSUS_INTERVAL: Duration = Duration::from_secs(1);

#[tokio::main]
async fn main() -> Result<()> {
    let command = Cli::parse().command;
    // The stderr of a pipe is for its own errors: no log, unless asked for.
    if !matches!(command, Command::Pipe(_)) || std::env::var_os("RUST_LOG").is_some() {
        tracing_subscriber::fmt()
            .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
            .with_writer(io::stderr)
            .init();
    }

    match command {
        Command::Folder {
            dir,
            no_watch,
            share,
        } => {
            let site = Site::open(&dir).with_context(|| format!("open {}", dir.display()))?;
            let watcher = if no_watch {
                None
            } else {
                Some(Watcher::start(site.root())?)
            };
            let changes = watcher.as_ref().map(Watcher::changes);
            share_origin(Origin::Folder(site), changes, share).await
        }
        Command::Man => Ok(man::print()?),
        // Exit now: a blocked read of stdin would hold the runtime.
        Command::Pipe(pipe) => std::process::exit(pipe.run().await.into()),
        Command::Mcp { web_url, any_host } => {
            // Exit now, not when the runtime's blocking pool is done: a stdin
            // read, or a write to a client that stopped reading, would hold it.
            let code = match mcp::run(&web_url, any_host).await {
                Ok(()) => 0,
                Err(error) => {
                    eprintln!("Error: {error:#}");
                    1
                }
            };
            std::process::exit(code)
        }
        Command::Port { target, share } => {
            let address = (target.host.as_str(), target.port);
            if tokio::net::TcpStream::connect(address).await.is_err() {
                println!("! nothing answers on {target} yet");
            }
            share_origin(Origin::Port(Upstream::new(target)), None, share).await
        }
    }
}

async fn share_origin(
    origin: Origin,
    changes: Option<Sender<Change>>,
    share: ShareArgs,
) -> Result<()> {
    println!("sharing {origin}");
    let mut edits = changes.as_ref().map(Sender::subscribe);

    let provider = Provider::spawn(ProviderOpts {
        origin,
        changes,
        reach: Reach::Internet {
            relays: share.relay.map_or_else(relay_ladder, |url| vec![url]),
        },
        ice: if share.host_ice {
            IceConfig::host_only()
        } else {
            IceConfig::default()
        },
    })
    .await?;

    let ticket = provider.ticket().encode();
    println!();
    println!("  hash  {ticket}");
    println!(
        "  open  {}/share/{ticket}/",
        share.web_url.trim_end_matches('/')
    );
    println!();
    if edits.is_some() {
        println!("an edit on disk reloads the open pages");
    }
    println!("ctrl-c to stop");

    let mut last = None;
    loop {
        tokio::select! {
            _ = tokio::signal::ctrl_c() => break,
            Some(Ok(change)) = async { Some(edits.as_mut()?.recv().await) } => {
                let paths = if change.paths.is_empty() { "the folder".to_owned() } else { change.paths.join(" ") };
                println!("~ changed {paths}");
            }
            () = tokio::time::sleep(CENSUS_INTERVAL) => {
                let sessions = provider.session_count();
                if last != Some(sessions) {
                    println!("* {sessions} browser{} on WebRTC", if sessions == 1 { "" } else { "s" });
                    last = Some(sessions);
                }
            }
        }
    }
    Ok(provider.shutdown().await?)
}
