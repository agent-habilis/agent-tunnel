//! The `agent-tunnel` command: share a folder or a local port, and print
//! the link. In a terminal it draws a dashboard of the share; piped, or with
//! `--plain`, it prints 1 line per event.
// The dashboard's components are coroutines, as visage's are generators.
#![feature(coroutines)]

mod dashboard;

use std::io::{self, IsTerminal as _};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use agent_tunnel::monitor::{Echo, Monitor};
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
    /// Print 1 line per event, as for a pipe or a log, in place of the
    /// dashboard.
    #[arg(long)]
    plain: bool,
}

const CENSUS_INTERVAL: Duration = Duration::from_secs(1);

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .with_writer(io::stderr)
        .init();

    match Cli::parse().command {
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
            let mode = if no_watch { "snapshot" } else { "live" };
            share_origin(Origin::Folder(site), changes, share, mode).await
        }
        Command::Port { target, share } => {
            let address = (target.host.as_str(), target.port);
            if tokio::net::TcpStream::connect(address).await.is_err() {
                println!("! nothing answers on {target} yet");
            }
            share_origin(Origin::Port(Upstream::new(target)), None, share, "proxy").await
        }
    }
}

/// Whether to draw the dashboard: in a terminal that can, and not asked for
/// plain lines.
fn wants_dashboard(plain: bool) -> bool {
    !plain && io::stdout().is_terminal() && std::env::var("TERM").is_ok_and(|term| term != "dumb")
}

async fn share_origin(
    origin: Origin,
    changes: Option<Sender<Change>>,
    share: ShareArgs,
    mode: &'static str,
) -> Result<()> {
    let dashboard = wants_dashboard(share.plain);
    let origin_text = origin.to_string();
    println!("sharing {origin}");
    let mut edits = changes.as_ref().map(Sender::subscribe);
    let monitor = Arc::new(Monitor::new(if dashboard {
        Echo::Silent
    } else {
        Echo::Lines
    }));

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
        monitor: Arc::clone(&monitor),
    })
    .await?;

    let ticket = provider.ticket().encode();
    let link = format!("{}/share/{ticket}/", share.web_url.trim_end_matches('/'));
    if dashboard {
        let shared = dashboard::Dashboard {
            origin: origin_text,
            link,
            mode,
        };
        dashboard::run(shared, &provider, &monitor, edits).await?;
        return Ok(provider.shutdown().await?);
    }
    println!();
    println!("  hash  {ticket}");
    println!("  open  {link}");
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
