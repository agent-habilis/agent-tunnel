//! The [`Tunnel`]: 1 viewer's connection to a provider, and the endpoint
//! helpers that the provider side shares with it.

use std::sync::Arc;
use std::time::Duration;

use agent_tunnel_proto::{
    HTTP_ALPN, Headers, RequestHead, ResponseHead, Ticket, encode_head, read_head, relay_list,
};
use habilis_network_iroh_webrtc_transport::iroh::address_lookup::{PkarrPublisher, PkarrResolver};
use habilis_network_iroh_webrtc_transport::iroh::endpoint::{
    Builder, Connection, IdleTimeout, Path, QuicTransportConfig, presets,
};
use habilis_network_iroh_webrtc_transport::iroh::{
    Endpoint, EndpointAddr, EndpointId, RelayMode, RelayUrl, SecretKey, TransportAddr,
};
use habilis_network_iroh_webrtc_transport::{
    BrowserHubTransport, WEBRTC_TRANSPORT_ID, WebRtcHandle, custom_addr,
};
use wasm_bindgen::JsValue;
use wasm_bindgen::prelude::wasm_bindgen;
use wasm_bindgen_futures::spawn_local;

use crate::{TunnelEvents, TunnelResponse, negotiate, relay_identity};

/// An endpoint builder with every lookup that a browser has: pkarr publish
/// and resolve over HTTPS. UDP, mDNS, DHT and DNS do not exist in a browser.
///
/// `relays` is the relay map. A provider gets the whole relay list, and homes
/// on the fastest of it. A viewer needs only the relay in its ticket: to
/// measure every relay of the list before it goes online delays each connect.
pub(crate) fn online_builder(key: SecretKey, relays: Vec<RelayUrl>) -> Builder {
    Endpoint::builder(presets::Minimal)
        .secret_key(key)
        .relay_mode(relay_identity::relay_mode(relays))
        .address_lookup(PkarrPublisher::n0_dns())
        .address_lookup(PkarrResolver::n0_dns())
}

/// The QUIC settings of the data connection. A provider tab can die with no
/// event at all (a crash, a lost network): then only silence tells. The
/// default idle timeout is 30 s; a keep-alive every 2 s lets a 10 s timeout
/// fire only on a dead path.
fn data_transport_config() -> QuicTransportConfig {
    let idle: IdleTimeout = Duration::from_secs(10)
        .try_into()
        .expect("10 s is far below the QUIC varint bound of 2^62 ms");
    QuicTransportConfig::builder()
        .keep_alive_interval(Duration::from_secs(2))
        .max_idle_timeout(Some(idle))
        .build()
}

/// The builder of the data endpoint: no relay, and only the WebRTC transport
/// of `handle`, so the connection has no other path to settle on.
fn data_builder(key: SecretKey, handle: &WebRtcHandle) -> Builder {
    let builder = Endpoint::builder(presets::Minimal)
        .secret_key(key)
        .relay_mode(RelayMode::Disabled)
        .transport_config(data_transport_config());
    let transport = handle.transport();
    let selector = handle.path_selector();
    builder
        .add_custom_transport(transport)
        .path_selector(selector)
}

/// The transport that carries a connection's traffic now: `webrtc`, `relay`,
/// `ip`, or `none`. For the viewer's tunnel and each of the provider's viewers.
pub(crate) fn transport_of(connection: &Connection) -> String {
    let paths = connection.paths();
    let Some(selected) = paths.iter().find(Path::is_selected) else {
        return "none".to_owned();
    };
    let label = match selected.remote_addr() {
        TransportAddr::Custom(custom) if custom.id() == WEBRTC_TRANSPORT_ID => "webrtc",
        TransportAddr::Custom(custom) => return format!("custom({})", custom.id()),
        TransportAddr::Ip(_) => "ip",
        TransportAddr::Relay(_) => "relay",
        other => return format!("{other:?}"),
    };
    label.to_owned()
}

/// The QUIC round-trip time of a connection on its selected path, in ms.
pub(crate) fn rtt_ms_of(connection: &Connection) -> Option<f64> {
    let paths = connection.paths();
    let selected = paths.iter().find(Path::is_selected)?;
    let rtt = connection.rtt(selected.id())?;
    Some(rtt.as_secs_f64() * 1000.0)
}

/// A JS error with the step that failed: "dial the provider: timed out".
pub(crate) fn err(step: &str, error: &impl std::fmt::Display) -> JsValue {
    JsValue::from_str(&format!("{step}: {error}"))
}

/// An endpoint of a viewer's tunnel. It is closed with the tunnel, and when
/// [`Tunnel::connect`] fails: an endpoint that is only dropped says nothing to
/// its relay.
#[derive(Debug)]
struct Owned(Endpoint);

impl Owned {
    /// Close it beside the caller: a close waits for the peer, for seconds, and
    /// a new connection must not wait for it. A second close does nothing.
    fn close(&self) {
        let endpoint = self.0.clone();
        spawn_local(async move { endpoint.close().await });
    }
}

impl Drop for Owned {
    fn drop(&mut self) {
        self.close();
    }
}

/// The codings that [`TunnelResponse`] decodes.
const ACCEPT_ENCODING: &str = "br, gzip";

/// 1 connection to 1 provider.
#[wasm_bindgen]
#[derive(Debug)]
pub struct Tunnel {
    connection: Connection,
    /// The provider, if the connection runs over a WebRTC session to it.
    webrtc_peer: Option<EndpointId>,
    /// Held to keep them bound: a dropped endpoint closes its connections.
    /// The signal endpoint has the tunnel's key, so its id is this viewer's.
    signal: Owned,
    data: Option<Owned>,
    hub: Arc<BrowserHubTransport>,
}

#[wasm_bindgen]
impl Tunnel {
    /// Connect to the provider that `ticket` names.
    ///
    /// # Errors
    /// The ticket does not decode, or no connection can be made.
    pub async fn connect(ticket: String) -> Result<Tunnel, JsValue> {
        console_error_panic_hook::set_once();
        let ticket = Ticket::decode(&ticket).map_err(|error| err("decode the hash", &error))?;

        let key = SecretKey::generate();
        let local = key.public();
        // No relay in the ticket: home on the list, and pkarr finds the
        // provider's relay.
        let relays = ticket
            .relay
            .clone()
            .map_or_else(relay_list, |url| vec![url]);
        let signal = online_builder(key.clone(), relays)
            .bind()
            .await
            .map_err(|error| err("bind the signal endpoint", &error))?;
        let signal = Owned(signal);
        signal.0.online().await;

        let hub = BrowserHubTransport::new(local);
        let handle = WebRtcHandle::new(Arc::clone(&hub));

        let (connection, data, webrtc_peer) =
            match negotiate::negotiate(&signal.0, &ticket, local, &hub).await {
                Ok(remote) => {
                    let data = data_builder(key, &handle)
                        .bind()
                        .await
                        .map_err(|error| err("bind the data endpoint", &error))?;
                    let data = Owned(data);
                    let target = EndpointAddr::from_parts(
                        remote,
                        [TransportAddr::Custom(custom_addr(remote))],
                    );
                    let connection = data
                        .0
                        .connect(target, HTTP_ALPN)
                        .await
                        .map_err(|error| err("dial the provider over WebRTC", &error))?;
                    (connection, Some(data), Some(remote))
                }
                Err(error) => {
                    web_sys::console::warn_1(&JsValue::from_str(&format!(
                        "agent-tunnel: no WebRTC session ({}), using the relay",
                        error.as_string().unwrap_or_default()
                    )));
                    let connection = signal
                        .0
                        .connect(negotiate::provider_addr(&ticket), HTTP_ALPN)
                        .await
                        .map_err(|relay_error| {
                            err("dial the provider over the relay", &relay_error)
                        })?;
                    (connection, None, None)
                }
            };

        Ok(Self {
            connection,
            webrtc_peer,
            signal,
            data,
            hub,
        })
    }

    /// Send 1 request. `headers_json` is a JSON list of `[name, value]` pairs.
    ///
    /// # Errors
    /// The stream fails, or the provider answers with a bad head.
    pub async fn fetch(
        &self,
        method: String,
        path: String,
        headers_json: String,
        body: Option<Vec<u8>>,
    ) -> Result<TunnelResponse, JsValue> {
        let mut headers: Headers =
            serde_json::from_str(&headers_json).map_err(|error| err("read the headers", &error))?;
        // The page cannot send this header, and the browser does not decode
        // a response that a service worker makes: the tunnel is its own hop.
        headers.retain(|(name, _)| !name.eq_ignore_ascii_case("accept-encoding"));
        headers.push(("accept-encoding".into(), ACCEPT_ENCODING.into()));
        let request = RequestHead {
            method,
            path,
            headers,
        };
        let (mut send, mut recv) = self
            .connection
            .open_bi()
            .await
            .map_err(|error| err("open a stream", &error))?;
        let encoded = encode_head(&request).map_err(|error| err("encode the request", &error))?;
        send.write_all(&encoded)
            .await
            .map_err(|error| err("send the request", &error))?;
        if let Some(body) = body {
            send.write_all(&body)
                .await
                .map_err(|error| err("send the request body", &error))?;
        }
        send.finish()
            .map_err(|error| err("finish the request", &error))?;

        let head: ResponseHead = read_head(&mut recv)
            .await
            .map_err(|error| err("read the response", &error))?;
        Ok(TunnelResponse::new(head, recv))
    }

    /// The changes that the provider pushes, for a watched folder. Resolves
    /// at the first change, and fails when the connection closes first: a
    /// provider with nothing to watch never opens the stream.
    ///
    /// # Errors
    /// The connection closes before the stream opens.
    pub async fn events(&self) -> Result<TunnelEvents, JsValue> {
        let recv = self
            .connection
            .accept_uni()
            .await
            .map_err(|error| err("accept the change stream", &error))?;
        Ok(TunnelEvents::new(recv))
    }

    /// Has the connection closed?
    ///
    /// The data connection has no path but its WebRTC session, and iroh keeps
    /// a connection with no path until its idle timeout. So a session that
    /// the hub removed (its channel closed, or its peer connection failed)
    /// closes the connection here, and the fetches in flight fail at once.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn closed(&self) -> bool {
        if self.connection.close_reason().is_some() {
            return true;
        }
        let session_lost = self
            .webrtc_peer
            .is_some_and(|peer| self.hub.peer_connection(&peer).is_none());
        if session_lost {
            self.connection
                .close(0u32.into(), b"the WebRTC session closed");
        }
        session_lost
    }

    /// This viewer's endpoint id, hex: the provider sees the connection come
    /// from it, and both ends name the viewer after it.
    #[wasm_bindgen(getter, js_name = "localId")]
    #[must_use]
    pub fn local_id(&self) -> String {
        self.signal.0.id().to_string()
    }

    /// The transport that carries the traffic now: `webrtc`, `relay`, `ip`,
    /// or `none`.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn transport(&self) -> String {
        transport_of(&self.connection)
    }

    /// The QUIC round-trip time on the selected path, in ms. The same
    /// measure on every transport.
    #[wasm_bindgen(getter, js_name = "rttMs")]
    #[must_use]
    pub fn rtt_ms(&self) -> Option<f64> {
        rtt_ms_of(&self.connection)
    }

    /// Close the connection, at once for the peer, and then the endpoints.
    /// Idempotent.
    pub fn close(&self) {
        self.connection.close(0u32.into(), b"bye");
        self.signal.close();
        if let Some(data) = &self.data {
            data.close();
        }
    }
}
