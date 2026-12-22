//! The shares this server holds open, for as long as it runs.

use std::path::{Path, PathBuf};
use std::time::Instant;

use agent_tunnel::origin::Origin;
use agent_tunnel::provider::{Provider, ProviderOpts, Reach};
use agent_tunnel::site::Site;
use agent_tunnel::target::Target;
use agent_tunnel::upstream::Upstream;
use agent_tunnel::watcher::Watcher;
use agent_tunnel_proto::{Change, relay_ladder};
use anyhow::{Context as _, Result, bail};
use habilis_network_iroh_webrtc_transport::IceConfig;
use serde::Serialize;
use tokio::sync::broadcast;

/// 1 open share: what it shares, its link, and the provider that serves it.
struct Share {
    id: String,
    /// `folder` or `port`.
    kind: &'static str,
    /// The folder's path, or the server's URL.
    what: String,
    link: String,
    started: Instant,
    provider: Provider,
    /// Kept for the life of the share: dropping it stops the reloads.
    _watcher: Option<Watcher>,
}

/// What a tool says of 1 share.
#[derive(Debug, Serialize)]
pub(crate) struct ShareView {
    id: String,
    kind: &'static str,
    what: String,
    link: String,
    /// Browsers connected now.
    browsers: usize,
    uptime_seconds: u64,
}

impl Share {
    fn view(&self) -> ShareView {
        let browsers = self.provider.session_count();
        let uptime = self.started.elapsed();
        ShareView {
            id: self.id.clone(),
            kind: self.kind,
            what: self.what.clone(),
            link: self.link.clone(),
            browsers,
            uptime_seconds: uptime.as_secs(),
        }
    }
}

/// The open shares, and where their links point.
pub(crate) struct Shares {
    web_url: String,
    open: Vec<Share>,
    next: u32,
}

impl Shares {
    /// No shares yet; links open on `web_url`.
    pub(crate) fn new(web_url: &str) -> Self {
        Self {
            web_url: web_url.trim_end_matches('/').to_owned(),
            open: Vec::new(),
            next: 1,
        }
    }

    /// Share `path`, or return the share that has it open already.
    pub(crate) async fn folder(&mut self, path: &Path, watch: bool) -> Result<ShareView> {
        let folder = std::fs::canonicalize(path)
            .with_context(|| format!("no folder at {}", path.display()))?;
        refuse_broad(&folder)?;
        let what = folder.display().to_string();
        if let Some(open) = self.find("folder", &what) {
            return Ok(open);
        }
        let site = Site::open(&folder).with_context(|| format!("open {what}"))?;
        let watcher = if watch {
            Some(Watcher::start(site.root())?)
        } else {
            None
        };
        let changes = watcher.as_ref().map(Watcher::changes);
        let provider = spawn(Origin::Folder(site), changes).await?;
        Ok(self.add("folder", what, provider, watcher))
    }

    /// Share the local server at `target`, or return the share that has it
    /// open already, and whether anything answers there now.
    pub(crate) async fn port(&mut self, target: Target) -> Result<(ShareView, bool)> {
        let what = format!("http://{target}");
        let answers = tokio::net::TcpStream::connect((target.host.as_str(), target.port))
            .await
            .is_ok();
        if let Some(open) = self.find("port", &what) {
            return Ok((open, answers));
        }
        let provider = spawn(Origin::Port(Upstream::new(target)), None).await?;
        Ok((self.add("port", what, provider, None), answers))
    }

    fn find(&self, kind: &str, what: &str) -> Option<ShareView> {
        let open = self
            .open
            .iter()
            .find(|share| share.kind == kind && share.what == what);
        open.map(Share::view)
    }

    fn add(
        &mut self,
        kind: &'static str,
        what: String,
        provider: Provider,
        watcher: Option<Watcher>,
    ) -> ShareView {
        let id = format!("s{}", self.next);
        self.next += 1;
        let ticket = provider.ticket().encode();
        let share = Share {
            id,
            kind,
            what,
            link: format!("{}/share/{ticket}/", self.web_url),
            started: Instant::now(),
            provider,
            _watcher: watcher,
        };
        let view = share.view();
        self.open.push(share);
        view
    }

    /// Every open share.
    pub(crate) fn list(&self) -> Vec<ShareView> {
        self.open.iter().map(Share::view).collect()
    }

    /// 1 share, by id.
    pub(crate) fn status(&self, id: &str) -> Option<ShareView> {
        self.open
            .iter()
            .find(|share| share.id == id)
            .map(Share::view)
    }

    /// Stop the share `id`. Returns what it was, or `None` with no such share.
    pub(crate) async fn stop(&mut self, id: &str) -> Result<Option<ShareView>> {
        let Some(index) = self.open.iter().position(|share| share.id == id) else {
            return Ok(None);
        };
        let share = self.open.remove(index);
        let view = share.view();
        share.provider.shutdown().await?;
        Ok(Some(view))
    }

    /// Stop every share, when the server ends.
    pub(crate) async fn stop_all(&mut self) {
        for share in self.open.drain(..) {
            if let Err(error) = share.provider.shutdown().await {
                tracing::warn!(%error, id = share.id, "a share did not stop cleanly");
            }
        }
    }
}

/// A provider on the relay ladder, as the CLI starts one.
async fn spawn(origin: Origin, changes: Option<broadcast::Sender<Change>>) -> Result<Provider> {
    let options = ProviderOpts {
        origin,
        changes,
        reach: Reach::Internet {
            relays: relay_ladder(),
        },
        ice: IceConfig::default(),
    };
    Ok(Provider::spawn(options).await?)
}

/// Refuse the folders that hold far more than an artifact: the root and the
/// home folder. The model is told to share the folder that holds the
/// artifact; this stops the worst slip.
fn refuse_broad(folder: &Path) -> Result<()> {
    let home: Option<PathBuf> = std::env::var_os("HOME").map(PathBuf::from);
    let home = home.and_then(|home| std::fs::canonicalize(home).ok());
    if folder.parent().is_none() || Some(folder) == home.as_deref() {
        bail!(
            "refusing to share {}: share the folder that holds the artifact, not the whole home or disk",
            folder.display()
        );
    }
    Ok(())
}
