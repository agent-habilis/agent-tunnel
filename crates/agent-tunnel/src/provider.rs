//! The provider: 1 endpoint that serves an [`Origin`] to many browsers.

use std::time::Duration;

use agent_tunnel_proto::{Change, HTTP_ALPN, SIGNAL_ALPN, Ticket};
use anyhow::{Context as _, Result};
use habilis_network_iroh_webrtc_transport::iroh::address_lookup::{
    DnsAddressLookup, PkarrPublisher, PkarrResolver,
};
use habilis_network_iroh_webrtc_transport::iroh::endpoint::presets;
use habilis_network_iroh_webrtc_transport::iroh::protocol::Router;
use habilis_network_iroh_webrtc_transport::iroh::{Endpoint, RelayMode, RelayUrl, SecretKey};
use habilis_network_iroh_webrtc_transport::{IceConfig, WebRtcHandle, WebRtcTransport};
use tokio::sync::broadcast;
use tokio::time;

use crate::http::HttpAcceptor;
use crate::origin::Origin;
use crate::signal::SignalAcceptor;

/// How long to wait for a relay before the ticket goes out without one.
const ONLINE_TIMEOUT: Duration = Duration::from_secs(10);

/// Where a provider can be reached from.
#[derive(Debug)]
#[non_exhaustive]
pub enum Reach {
    /// Loopback and LAN only: no relay, no address lookup. For tests.
    Local,
    /// The internet: home on these relays, and publish to and resolve from
    /// pkarr and DNS.
    Internet {
        /// The relays to home on, in order of preference.
        relays: Vec<RelayUrl>,
    },
}

#[expect(
    clippy::exhaustive_structs,
    reason = "the options of `Provider::spawn`: the binary and the tests build them field by field"
)]
/// What [`Provider::spawn`] starts with.
#[derive(Debug)]
pub struct ProviderOpts {
    /// What to share.
    pub origin: Origin,
    /// Changes on disk to push to each viewer: see [`crate::watch`].
    pub changes: Option<broadcast::Sender<Change>>,
    /// Where the provider can be reached from.
    pub reach: Reach,
    /// The ICE servers for the WebRTC data channels.
    pub ice: IceConfig,
}

/// A running provider: an endpoint that answers viewers from an origin until
/// it shuts down.
#[derive(Debug)]
pub struct Provider {
    endpoint: Endpoint,
    router: Router,
    handle: WebRtcHandle,
}

impl Provider {
    /// Bind the endpoint and start to accept.
    ///
    /// # Errors
    /// The endpoint does not bind.
    pub async fn spawn(opts: ProviderOpts) -> Result<Self> {
        let key = SecretKey::generate();
        let id = key.public();
        let handle = WebRtcHandle::new(WebRtcTransport::new(id));

        // Additive: native peers keep iroh's own transports, and a browser
        // gets WebRTC. The selector ranks ip > webrtc > relay. Without it, a
        // fresh WebRTC path has no RTT sample, and iroh keeps the relay.
        let online = matches!(opts.reach, Reach::Internet { .. });
        let builder = Endpoint::builder(presets::Minimal).secret_key(key);
        let builder = match opts.reach {
            Reach::Local => builder.relay_mode(RelayMode::Disabled),
            Reach::Internet { relays } => builder
                .relay_mode(RelayMode::custom(relays))
                .address_lookup(PkarrPublisher::n0_dns())
                .address_lookup(PkarrResolver::n0_dns())
                .address_lookup(DnsAddressLookup::n0_dns()),
        };
        let endpoint = builder
            .add_custom_transport(handle.transport())
            .path_selector(handle.path_selector())
            .bind()
            .await
            .context("bind the provider endpoint")?;

        if online
            && time::timeout(ONLINE_TIMEOUT, endpoint.online())
                .await
                .is_err()
        {
            println!("! no relay reached in {ONLINE_TIMEOUT:?}; the ticket has no relay");
        }

        let router = Router::builder(endpoint.clone())
            .accept(
                SIGNAL_ALPN,
                SignalAcceptor::new(handle.clone(), id, opts.ice),
            )
            .accept(
                HTTP_ALPN,
                HttpAcceptor::new(opts.origin, handle.clone(), opts.changes),
            )
            .spawn();

        Ok(Self {
            endpoint,
            router,
            handle,
        })
    }

    /// The iroh endpoint that viewers dial.
    #[must_use]
    pub fn endpoint(&self) -> &Endpoint {
        &self.endpoint
    }

    /// The ticket of the link: the endpoint id and the relay it is homed on,
    /// if it has one yet.
    #[must_use]
    pub fn ticket(&self) -> Ticket {
        Ticket {
            id: self.endpoint.id(),
            relay: self.endpoint.addr().relay_urls().next().cloned(),
        }
    }

    /// The number of browsers with a live data channel.
    #[must_use]
    pub fn session_count(&self) -> usize {
        self.handle.session_count()
    }

    /// # Errors
    /// The router does not shut down cleanly.
    pub async fn shutdown(self) -> Result<()> {
        self.router.shutdown().await.context("shut the router down")
    }
}
