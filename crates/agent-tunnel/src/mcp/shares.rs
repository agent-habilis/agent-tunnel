//! The shares this server holds open, for as long as it runs.
//!
//! The list sits behind a lock that is held only to read or change it,
//! never across a provider's start or stop or a network wait: a slow call
//! must not stall the others, or the server's exit.

use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use agent_tunnel::listing;
use agent_tunnel::origin::Origin;
use agent_tunnel::provider::{Provider, ProviderOpts, Reach};
use agent_tunnel::site::Site;
use agent_tunnel::target::Target;
use agent_tunnel::upstream::Upstream;
use agent_tunnel::watcher::Watcher;
use agent_tunnel_proto::{Change, relay_list};
use anyhow::{Context as _, Result, bail};
use habilis_network_iroh_webrtc_transport::IceConfig;
use serde::Serialize;
use tokio::sync::broadcast;

/// How long `share_port` waits to tell whether a server answers.
const PROBE_TIMEOUT: Duration = Duration::from_secs(2);

/// What makes 2 shares the same: the folder's or file's canonical path,
/// compared as a path (its display string loses bytes that are not UTF-8),
/// or the server's URL.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Key {
    Folder(PathBuf),
    File(PathBuf),
    Port(String),
}

/// 1 open share: what it shares, its link, and the provider that serves it.
struct Share {
    id: String,
    key: Key,
    /// Whether open pages reload on a change: a folder's or file's setting,
    /// false for a port.
    watch: bool,
    /// `folder`, `file` or `port`.
    kind: &'static str,
    /// The folder's or file's path, or the server's URL.
    what: String,
    link: String,
    /// Whether the link names a relay: without one, a browser elsewhere
    /// cannot reach the share.
    relay: bool,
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
    /// false when no relay answered: the link may not open from elsewhere,
    /// so stop the share and start it again.
    relay: bool,
    /// Browsers connected now.
    browsers: usize,
    uptime_seconds: u64,
}

impl ShareView {
    /// Its id, to name it in a message.
    fn id(&self) -> &str {
        &self.id
    }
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
            relay: self.relay,
            browsers,
            uptime_seconds: uptime.as_secs(),
        }
    }
}

/// What a new share is, before it has an id and a link.
struct Entry {
    kind: &'static str,
    key: Key,
    what: String,
    watch: bool,
    /// What the link opens, below `/share/<ticket>/`: a file's encoded
    /// name, else empty.
    page: String,
}

/// The list itself.
struct Open {
    shares: Vec<Share>,
    next: u32,
}

/// The open shares, where their links point, and which hosts a port share
/// may reach.
pub(crate) struct Shares {
    web_url: String,
    any_host: bool,
    /// Where each provider can be reached from: a function, as a `Reach`
    /// is spent on 1 provider.
    reach: fn() -> Reach,
    open: Mutex<Open>,
}

impl Shares {
    /// No shares yet; links open on `web_url`. A port share reaches this
    /// machine only, unless `any_host`.
    pub(crate) fn new(web_url: &str, any_host: bool) -> Self {
        Self {
            web_url: web_url.trim_end_matches('/').to_owned(),
            any_host,
            reach: internet,
            open: Mutex::new(Open {
                shares: Vec::new(),
                next: 1,
            }),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Open> {
        self.open
            .lock()
            .expect("a panic while the list was held would have ended the server already")
    }

    /// Share `folder`, which the caller checked, or return its open share.
    pub(crate) async fn folder(&self, folder: &Path, watch: bool) -> Result<ShareView> {
        self.site("folder", Key::Folder(folder.to_path_buf()), folder, watch)
            .await
    }

    /// Share the file at `file` alone, which the caller checked, or return
    /// its open share.
    pub(crate) async fn file(&self, file: &Path, watch: bool) -> Result<ShareView> {
        self.site("file", Key::File(file.to_path_buf()), file, watch)
            .await
    }

    /// Share the folder or file at `path`, as `key` says, or return its
    /// open share.
    async fn site(
        &self,
        kind: &'static str,
        key: Key,
        path: &Path,
        watch: bool,
    ) -> Result<ShareView> {
        let what = path.display().to_string();
        if let Some((open, open_watch)) = self.find(&key) {
            if open_watch != watch {
                bail!(
                    "{what} is shared already as {}, with watch {open_watch}: stop_share it first to change watch",
                    open.id()
                );
            }
            return Ok(open);
        }
        let site = if matches!(key, Key::File(_)) {
            Site::open_file(path)
        } else {
            Site::open(path)
        }
        .with_context(|| format!("open {what}"))?;
        let watcher = match (watch, site.only()) {
            (false, _) => None,
            (true, None) => Some(Watcher::start(site.root())?),
            (true, Some(name)) => Some(Watcher::start_file(site.root(), name)?),
        };
        let changes = watcher.as_ref().map(Watcher::changes);
        let page = site.only().map(listing::encode_name).unwrap_or_default();
        let provider = spawn(Origin::Folder(site), changes, (self.reach)()).await?;
        let entry = Entry {
            kind,
            key,
            what,
            watch,
            page,
        };
        self.add(entry, provider, watcher).await
    }

    /// Share the server at `target`, or return its open share, and whether
    /// a server answers there now.
    pub(crate) async fn port(&self, target: Target) -> Result<(ShareView, bool)> {
        if !self.any_host && !is_loopback(&target.host) {
            bail!(
                "{} is another machine: share_port shares a server on this one (localhost:<port>). \
                 The user can allow other hosts with `agent-tunnel mcp --any-host`",
                target.host
            );
        }
        let what = format!("http://{target}");
        let probe = tokio::net::TcpStream::connect((target.host.as_str(), target.port));
        let answers = matches!(tokio::time::timeout(PROBE_TIMEOUT, probe).await, Ok(Ok(_)));
        let key = Key::Port(what.clone());
        if let Some((open, _)) = self.find(&key) {
            return Ok((open, answers));
        }
        let provider = spawn(Origin::Port(Upstream::new(target)), None, (self.reach)()).await?;
        let entry = Entry {
            kind: "port",
            key,
            what,
            watch: false,
            page: String::new(),
        };
        Ok((self.add(entry, provider, None).await?, answers))
    }

    /// The open share of `key`, and its watch setting.
    fn find(&self, key: &Key) -> Option<(ShareView, bool)> {
        let open = self.lock();
        let share = open.shares.iter().find(|share| share.key == *key);
        share.map(|share| (share.view(), share.watch))
    }

    /// Add a started provider, unless a call that ran at the same time
    /// added the same share first: then this one stops, and that one is the
    /// answer, if it has the same watch setting.
    async fn add(
        &self,
        entry: Entry,
        provider: Provider,
        watcher: Option<Watcher>,
    ) -> Result<ShareView> {
        let Entry {
            kind,
            key,
            what,
            watch,
            page,
        } = entry;
        let ticket = provider.ticket();
        let relay = ticket.relay.is_some();
        let ticket = ticket.encode();
        let link = format!("{}/share/{ticket}/{page}", self.web_url);
        let (view, spare) = {
            let mut open = self.lock();
            let existing = open.shares.iter().find(|share| share.key == key);
            if let Some(existing) = existing {
                (existing.view(), Some((provider, existing.watch != watch)))
            } else {
                let id = format!("s{}", open.next);
                open.next += 1;
                let share = Share {
                    id,
                    key,
                    watch,
                    kind,
                    what,
                    link,
                    relay,
                    started: Instant::now(),
                    provider,
                    _watcher: watcher,
                };
                let view = share.view();
                open.shares.push(share);
                (view, None)
            }
        };
        if let Some((spare, clash)) = spare {
            stop_provider(spare).await;
            if clash {
                bail!(
                    "{} is shared already as {}, with watch {}: stop_share it first to change watch",
                    view.what,
                    view.id(),
                    !watch
                );
            }
        }
        Ok(view)
    }

    /// Every open share.
    pub(crate) fn list(&self) -> Vec<ShareView> {
        self.lock().shares.iter().map(Share::view).collect()
    }

    /// 1 share, by id.
    pub(crate) fn status(&self, id: &str) -> Option<ShareView> {
        self.lock()
            .shares
            .iter()
            .find(|share| share.id == id)
            .map(Share::view)
    }

    /// Stop the share `id`. Returns what it was, or `None` with no such share.
    pub(crate) async fn stop(&self, id: &str) -> Result<Option<ShareView>> {
        let share = {
            let mut open = self.lock();
            let Some(index) = open.shares.iter().position(|share| share.id == id) else {
                return Ok(None);
            };
            open.shares.remove(index)
        };
        let view = share.view();
        share.provider.shutdown().await?;
        Ok(Some(view))
    }

    /// Stop every share, when the server ends.
    pub(crate) async fn stop_all(&self) {
        let shares: Vec<Share> = std::mem::take(&mut self.lock().shares);
        for share in shares {
            stop_provider(share.provider).await;
        }
    }
}

/// Whether `host` is this machine.
fn is_loopback(host: &str) -> bool {
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    let address: Result<IpAddr, _> = bare.parse();
    bare.eq_ignore_ascii_case("localhost") || address.is_ok_and(|address| address.is_loopback())
}

async fn stop_provider(provider: Provider) {
    if let Err(error) = provider.shutdown().await {
        tracing::warn!(%error, "a share did not stop cleanly");
    }
}

/// The internet, on the relay list, as the CLI starts a provider.
fn internet() -> Reach {
    Reach::Internet {
        relays: relay_list(),
    }
}

async fn spawn(
    origin: Origin,
    changes: Option<broadcast::Sender<Change>>,
    reach: Reach,
) -> Result<Provider> {
    let options = ProviderOpts {
        origin,
        changes,
        reach,
        ice: IceConfig::default(),
    };
    Ok(Provider::spawn(options).await?)
}

#[cfg(test)]
mod tests {
    use agent_tunnel::provider::Reach;
    use agent_tunnel::target::Target;
    use percent_encoding::percent_decode_str;

    use super::{ShareView, Shares};

    const WEB: &str = "https://web.test";

    /// Shares that no relay or lookup serves.
    fn shares() -> Shares {
        Shares {
            reach: || Reach::Local,
            ..Shares::new(WEB, false)
        }
    }

    /// What follows `/share/<ticket>/` in the link of `view`.
    fn page(view: &ShareView) -> &str {
        let rest = view.link.strip_prefix("https://web.test/share/");
        let parts = rest.and_then(|rest| rest.split_once('/'));
        parts.map_or("no /share/<ticket>/", |(_, page)| page)
    }

    /// A folder with 1 file, `name`, and that file's canonical path.
    fn one_file(name: &str) -> anyhow::Result<(tempfile::TempDir, std::path::PathBuf)> {
        let dir = tempfile::tempdir()?;
        std::fs::write(dir.path().join(name), "text")?;
        let file = dir.path().canonicalize()?.join(name);
        Ok((dir, file))
    }

    #[tokio::test]
    async fn only_a_file_link_goes_past_the_ticket() -> anyhow::Result<()> {
        let (dir, file) = one_file("report.pdf")?;
        let shares = shares();
        let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
        let target: Target = listener
            .local_addr()?
            .to_string()
            .parse()
            .map_err(anyhow::Error::msg)?;
        let shared_file = shares.file(&file, false).await?;
        let folder = shares.folder(dir.path(), false).await?;
        let (port, _) = shares.port(target).await?;
        assert_eq!(
            page(&shared_file),
            "report.pdf",
            "a file's link opens the file"
        );
        assert!(
            folder.link.ends_with('/') && page(&folder).is_empty(),
            "a folder's link opens the folder: {}",
            folder.link
        );
        assert!(
            port.link.ends_with('/') && page(&port).is_empty(),
            "a port's link opens the server's root: {}",
            port.link
        );
        shares.stop_all().await;
        Ok(())
    }

    #[tokio::test]
    async fn a_file_name_is_encoded_in_its_link() -> anyhow::Result<()> {
        let name = "my plan #1? 50% é.txt";
        let (_dir, file) = one_file(name)?;
        let shares = shares();
        let view = shares.file(&file, false).await?;
        assert_eq!(
            page(&view),
            "my%20plan%20%231%3F%2050%25%20%C3%A9.txt",
            "a raw space, #, ? or % would end or change the path"
        );
        assert_eq!(
            percent_decode_str(page(&view)).decode_utf8()?,
            name,
            "the provider decodes the path back to the file's name"
        );
        shares.stop_all().await;
        Ok(())
    }

    #[tokio::test]
    async fn a_file_shared_again_has_the_same_link() -> anyhow::Result<()> {
        let (_dir, file) = one_file("a b.txt")?;
        let shares = shares();
        let first = shares.file(&file, false).await?;
        let second = shares.file(&file, false).await?;
        assert_eq!(second.link, first.link, "1 file has 1 open share");
        assert_eq!(page(&second), "a%20b.txt", "and its link opens the file");
        shares.stop_all().await;
        Ok(())
    }

    #[test]
    fn only_this_machine_is_loopback() {
        for host in [
            "localhost",
            "LOCALHOST",
            "127.0.0.1",
            "127.1.2.3",
            "::1",
            "[::1]",
        ] {
            assert!(
                super::is_loopback(host),
                "{host} names the local host, whose servers the user runs"
            );
        }
        for host in [
            "box.lan",
            "10.0.0.1",
            "169.254.169.254",
            "0.0.0.0",
            "example.com",
        ] {
            assert!(
                !super::is_loopback(host),
                "{host} reaches past this machine"
            );
        }
    }
}
