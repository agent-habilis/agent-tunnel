//! The provider: 1 endpoint that serves an [`Origin`] to many browsers.

use std::sync::Arc;
use std::time::Duration;

use agent_tunnel_proto::{Change, HTTP_ALPN, SIGNAL_ALPN, Ticket};
use habilis_network_iroh_webrtc_transport::iroh::address_lookup::{
    DnsAddressLookup, PkarrPublisher, PkarrResolver,
};
use habilis_network_iroh_webrtc_transport::iroh::endpoint::{BindError, Builder, presets};
use habilis_network_iroh_webrtc_transport::iroh::protocol::Router;
use habilis_network_iroh_webrtc_transport::iroh::{
    Endpoint, EndpointAddr, RelayMode, RelayUrl, SecretKey,
};
use habilis_network_iroh_webrtc_transport::{IceConfig, WebRtcHandle, WebRtcTransport};
use tokio::sync::broadcast;
use tokio::task::JoinError;
use tokio::time;

use crate::client_identity::{process_identity, relay_map};
use crate::http_acceptor::HttpAcceptor;
use crate::monitor::Monitor;
use crate::origin::Origin;
use crate::signal_acceptor::SignalAcceptor;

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
    /// Changes on disk to push to each viewer: see [`crate::watcher`].
    pub changes: Option<broadcast::Sender<Change>>,
    /// Where the provider can be reached from.
    pub reach: Reach,
    /// The ICE servers for the WebRTC data channels.
    pub ice: IceConfig,
    /// The record of viewers and requests, for the output.
    pub monitor: Arc<Monitor>,
}

/// A failure to start or to stop a [`Provider`].
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum ProviderError {
    /// The endpoint did not bind a socket.
    #[error("bind the provider endpoint")]
    Bind(#[from] BindError),
    /// A protocol handler panicked or was cancelled while the router shut
    /// down.
    #[error("shut the router down")]
    Shutdown(#[from] JoinError),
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
    pub async fn spawn(options: ProviderOpts) -> Result<Self, ProviderError> {
        let key = SecretKey::generate();
        let id = key.public();
        let handle = WebRtcHandle::new(WebRtcTransport::new(id));

        // Additive: native peers keep iroh's own transports, and a browser
        // gets WebRTC. The selector ranks ip > webrtc > relay. Without it, a
        // fresh WebRTC path has no RTT sample, and iroh keeps the relay.
        let online = matches!(options.reach, Reach::Internet { .. });
        let builder = Endpoint::builder(presets::Minimal).secret_key(key);
        let builder: Builder = match options.reach {
            Reach::Local => builder.relay_mode(RelayMode::Disabled),
            Reach::Internet { relays } => {
                let relays = relay_map(relays, process_identity().as_ref());
                builder
                    .relay_mode(RelayMode::Custom(relays))
                    .address_lookup(PkarrPublisher::n0_dns())
                    .address_lookup(PkarrResolver::n0_dns())
                    .address_lookup(DnsAddressLookup::n0_dns())
            }
        };
        let transport = handle.transport();
        let selector = handle.path_selector();
        let endpoint: Endpoint = builder
            .add_custom_transport(transport)
            .path_selector(selector)
            .bind()
            .await?;

        if online
            && time::timeout(ONLINE_TIMEOUT, endpoint.online())
                .await
                .is_err()
        {
            println!("! no relay reached in {ONLINE_TIMEOUT:?}; the ticket has no relay");
        }

        let signal = SignalAcceptor::new(handle.clone(), id, options.ice);
        let http = HttpAcceptor::new(
            options.origin,
            handle.clone(),
            options.changes,
            options.monitor,
        );
        let router: Router = Router::builder(endpoint.clone())
            .accept(SIGNAL_ALPN, signal)
            .accept(HTTP_ALPN, http)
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
        let home: EndpointAddr = self.endpoint.addr();
        Ticket {
            id: self.endpoint.id(),
            relay: home.relay_urls().next().cloned(),
        }
    }

    /// The number of browsers with a live data channel.
    #[must_use]
    pub fn session_count(&self) -> usize {
        self.handle.session_count()
    }

    /// Stop to accept, and close the endpoint.
    ///
    /// # Errors
    /// The router does not shut down cleanly.
    pub async fn shutdown(self) -> Result<(), ProviderError> {
        self.router.shutdown().await?;
        Ok(())
    }
}
