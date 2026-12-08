use std::io;
use std::path::PathBuf;
use std::time::Duration;

use agent_tunnel::provider::{Provider, ProviderOpts, Reach};
use agent_tunnel::site::Site;
use agent_tunnel_proto::relay_ladder;
use anyhow::{Context as _, Result};
use clap::{Parser, Subcommand};
use habilis_network_iroh_webrtc_transport::IceConfig;
use habilis_network_iroh_webrtc_transport::iroh_base::RelayUrl;

#[derive(Debug, Parser)]
#[command(version, about = "Share a folder with browsers, peer to peer")]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Debug, Subcommand)]
enum Command {
    /// Serve a folder of static files, and print the link to open it.
    Serve {
        /// The folder to share.
        dir: PathBuf,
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
    },
}

const CENSUS_INTERVAL: Duration = Duration::from_secs(1);

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .with_writer(io::stderr)
        .init();

    match Cli::parse().command {
        Command::Serve {
            dir,
            relay,
            web_url,
            host_ice,
        } => serve(dir, relay, &web_url, host_ice).await,
    }
}

async fn serve(dir: PathBuf, relay: Option<RelayUrl>, web_url: &str, host_ice: bool) -> Result<()> {
    let site = Site::open(&dir).with_context(|| format!("open {}", dir.display()))?;
    println!("sharing {}", site.root().display());

    let provider = Provider::spawn(ProviderOpts {
        site,
        reach: Reach::Internet {
            relays: relay.map_or_else(relay_ladder, |url| vec![url]),
        },
        ice: if host_ice {
            IceConfig::host_only()
        } else {
            IceConfig::default()
        },
    })
    .await?;

    let ticket = provider.ticket().encode();
    println!();
    println!("  hash  {ticket}");
    println!("  open  {}/app/{ticket}/", web_url.trim_end_matches('/'));
    println!();
    println!("ctrl-c to stop");

    let mut last = None;
    loop {
        tokio::select! {
            _ = tokio::signal::ctrl_c() => break,
            () = tokio::time::sleep(CENSUS_INTERVAL) => {
                let sessions = provider.session_count();
                if last != Some(sessions) {
                    println!("* {sessions} browser{} on WebRTC", if sessions == 1 { "" } else { "s" });
                    last = Some(sessions);
                }
            }
        }
    }
    provider.shutdown().await
}
