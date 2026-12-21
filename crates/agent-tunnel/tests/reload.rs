//! Hot reload of a folder: the provider pushes the changed paths to each
//! viewer on 1 unidirectional stream.

use std::sync::Arc;
use std::time::Duration;

use agent_tunnel::monitor::{Echo, Monitor};
use agent_tunnel::origin::Origin;
use agent_tunnel::provider::{Provider, ProviderOpts, Reach};
use agent_tunnel::site::Site;
use agent_tunnel::watcher::Watcher;
use agent_tunnel_proto::{Change, HTTP_ALPN, read_head};
use anyhow::Result;
use habilis_network_iroh_webrtc_transport::IceConfig;
use habilis_network_iroh_webrtc_transport::iroh::endpoint::{RecvStream, presets};
use habilis_network_iroh_webrtc_transport::iroh::{Endpoint, RelayMode};
use tokio::time::timeout;

const WAIT: Duration = Duration::from_secs(10);

/// Read batches until 1 names `path`. `FSEvents` can report a file written
/// just before the watch began, or a file of the last batch again, so the
/// edited path may come with others, or after a batch without it.
async fn batch_with(events: &mut RecvStream, path: &str) -> Result<Change> {
    loop {
        let change: Change = read_head(events).await?;
        if change.paths.iter().any(|changed| changed == path) {
            return Ok(change);
        }
    }
}

#[tokio::test]
async fn an_edit_on_disk_reaches_the_viewer() -> Result<()> {
    let dir = tempfile::tempdir()?;
    std::fs::create_dir(dir.path().join("css"))?;
    std::fs::write(dir.path().join("css/site.css"), "h1 { color: red }")?;
    let site = Site::open(dir.path())?;
    let watcher = Watcher::start(site.root())?;
    let provider = Provider::spawn(ProviderOpts {
        origin: Origin::Folder(site),
        changes: Some(watcher.changes()),
        reach: Reach::Local,
        ice: IceConfig::host_only(),
        monitor: Arc::new(Monitor::new(Echo::Silent)),
    })
    .await?;

    let client = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Disabled)
        .bind()
        .await?;
    let connection = client
        .connect(provider.endpoint().addr(), HTTP_ALPN)
        .await?;
    // The provider subscribes the connection when it accepts it: give the
    // accept a moment, and the OS watcher time to arm.
    tokio::time::sleep(Duration::from_millis(500)).await;

    std::fs::write(dir.path().join("css/site.css"), "h1 { color: blue }")?;
    let mut events = timeout(WAIT, connection.accept_uni()).await??;
    timeout(WAIT, batch_with(&mut events, "/css/site.css")).await??;

    std::fs::write(dir.path().join("index.html"), "<h1>new</h1>")?;
    timeout(WAIT, batch_with(&mut events, "/index.html")).await??;

    connection.close(0u32.into(), b"done");
    Ok(provider.shutdown().await?)
}
