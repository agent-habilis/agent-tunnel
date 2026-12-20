//! The provider in a tab: 1 endpoint that serves many viewers.
//!
//! iroh's `Router` needs `Send` handlers, and a JS function is not `Send`. So
//! this runs its own accept loop on the JS task queue, and dispatches on the
//! ALPN.

use std::cell::{Cell, RefCell};
use std::rc::Rc;
use std::sync::Arc;

use agent_tunnel_proto::{
    CUT_BODY, Change, HTTP_ALPN, Headers, RequestHead, ResponseHead, SIGNAL_ALPN, Ticket,
    encode_head, read_head, relay_ladder,
};
use habilis_network_iroh_webrtc_transport::iroh::endpoint::{
    Connection, Incoming, RecvStream, SendStream,
};
use habilis_network_iroh_webrtc_transport::iroh::{Endpoint, EndpointId, SecretKey};
use habilis_network_iroh_webrtc_transport::{
    BrowserHubTransport, IceServers, MAX_ENVELOPE_BYTES, SignalEnvelope, WebRtcHandle,
    browser_answer,
};
use js_sys::{Function, Promise, Reflect, Uint8Array};
use tokio::sync::broadcast;
use wasm_bindgen::JsValue;
use wasm_bindgen::prelude::wasm_bindgen;
use wasm_bindgen_futures::{JsFuture, spawn_local};

use crate::{err, online_builder, rtt_ms_of, transport_of};

/// A provider that answers each HTTP request with a JS handler.
///
/// The handler gets `(method, path, headersJson, viewer)`, `viewer` the id of
/// the connection the request came on, and returns a promise of
/// `{ status, headers, body }`: `headers` a list of `[name, value]` pairs,
/// `body` a `ReadableStream<Uint8Array>` or `null`.
#[wasm_bindgen]
#[derive(Debug)]
pub struct Provider {
    endpoint: Endpoint,
    ticket: String,
    /// Open HTTP connections: 1 per viewer tab.
    viewers: Rc<Cell<u32>>,
    /// Response body bytes sent since the last [`Provider::drain_bytes_sent`].
    bytes_sent: Rc<Cell<f64>>,
    /// The changes for [`Provider::notify`], to every viewer.
    changes: broadcast::Sender<Change>,
    /// The open HTTP connections, for [`Provider::connections_json`].
    connections: Viewers,
    hub: Arc<BrowserHubTransport>,
}

/// 1 open HTTP connection: 1 viewer tab.
#[derive(Debug)]
struct Viewer {
    /// Unique in this provider, from 1: the handler's `viewer` argument.
    id: u32,
    remote: EndpointId,
    /// When it opened, in ms since the epoch: `Date.now()`.
    opened_ms: f64,
    /// Response body bytes sent to it, in all.
    bytes: Rc<Cell<f64>>,
    connection: Connection,
}

type Viewers = Rc<RefCell<Vec<Viewer>>>;

/// A viewer that falls this far behind gets the next changes only, as from
/// the native provider.
const BACKLOG: usize = 16;

#[wasm_bindgen]
impl Provider {
    /// Bind the endpoint, reach a relay, and start to accept.
    ///
    /// # Errors
    /// The endpoint does not bind.
    pub async fn start(handler: Function) -> Result<Provider, JsValue> {
        console_error_panic_hook::set_once();
        let key = SecretKey::generate();
        let local = key.public();
        let hub = BrowserHubTransport::new(local);
        let handle = WebRtcHandle::new(Arc::clone(&hub));

        let builder = online_builder(key, relay_ladder())
            .alpns(vec![SIGNAL_ALPN.to_vec(), HTTP_ALPN.to_vec()]);
        let transport = handle.transport();
        let selector = handle.path_selector();
        let endpoint = builder
            .add_custom_transport(transport)
            .path_selector(selector)
            .bind()
            .await
            .map_err(|error| err("bind the provider endpoint", &error))?;
        endpoint.online().await;

        let relay = endpoint.addr().relay_urls().next().cloned();
        let ticket = Ticket { id: local, relay }.encode();

        let (changes, _) = broadcast::channel(BACKLOG);
        let counters = Counters::default();
        spawn_local(accept_loop(
            endpoint.clone(),
            Arc::clone(&hub),
            handler,
            counters.clone(),
            changes.clone(),
        ));
        Ok(Self {
            endpoint,
            ticket,
            viewers: counters.viewers,
            bytes_sent: counters.bytes_sent,
            changes,
            connections: counters.connections,
            hub,
        })
    }

    /// The encoded ticket of the link.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn ticket(&self) -> String {
        self.ticket.clone()
    }

    /// The number of viewers connected now.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn viewers(&self) -> u32 {
        self.viewers.get()
    }

    /// Response body bytes sent since the last call, which starts the count
    /// again from 0.
    #[wasm_bindgen(js_name = takeBytesSent)]
    #[must_use]
    pub fn drain_bytes_sent(&self) -> f64 {
        self.bytes_sent.replace(0.0)
    }

    /// Tell every viewer that files changed: paths below the site root,
    /// starting with `/`, not percent-encoded. No paths means "something
    /// changed". A viewer reloads what the paths touch, as for a watched
    /// folder of the native provider.
    pub fn notify(&self, paths: Vec<String>) {
        // An error means no viewer: nobody to tell.
        drop(self.changes.send(Change { paths }));
    }

    /// The open connections as JSON, 1 object each: `id`, `remote` (the
    /// viewer's endpoint id, hex), `openedMs`, `bytes` (sent to it in all),
    /// `transport` (`webrtc`, `relay`, …) and `rttMs` (or `null`).
    #[wasm_bindgen(js_name = connectionsJson)]
    #[must_use]
    pub fn connections_json(&self) -> String {
        let list: Vec<serde_json::Value> = self
            .connections
            .borrow()
            .iter()
            .map(|viewer| {
                serde_json::json!({
                    "id": viewer.id,
                    "remote": viewer.remote.to_string(),
                    "openedMs": viewer.opened_ms,
                    "bytes": viewer.bytes.get(),
                    "transport": transport_of(&viewer.connection),
                    "rttMs": rtt_ms_of(&viewer.connection),
                })
            })
            .collect();
        serde_json::Value::Array(list).to_string()
    }

    /// The WebRTC peer connection of a viewer, for its stats (the address and
    /// the type of the candidate pair in use), or `None` off WebRTC.
    #[wasm_bindgen(js_name = peerConnection)]
    #[must_use]
    pub fn peer_connection(&self, id: u32) -> Option<web_sys::RtcPeerConnection> {
        let remote = self
            .connections
            .borrow()
            .iter()
            .find(|viewer| viewer.id == id)?
            .remote;
        self.hub.peer_connection(&remote)
    }

    /// Stop to accept and close every connection.
    pub async fn stop(&self) {
        self.endpoint.close().await;
    }
}

/// The counts that the accept loop keeps and [`Provider`] reads.
#[derive(Debug, Clone, Default)]
struct Counters {
    viewers: Rc<Cell<u32>>,
    /// `f64`, the JS number: it is exact up to 2^53 bytes.
    bytes_sent: Rc<Cell<f64>>,
    connections: Viewers,
    /// The id of the last viewer.
    last_id: Rc<Cell<u32>>,
}

async fn accept_loop(
    endpoint: Endpoint,
    hub: Arc<BrowserHubTransport>,
    handler: Function,
    counters: Counters,
    changes: broadcast::Sender<Change>,
) {
    let local = endpoint.id();
    while let Some(incoming) = endpoint.accept().await {
        let hub = Arc::clone(&hub);
        let handler = handler.clone();
        let counters = counters.clone();
        let changes = changes.subscribe();
        spawn_local(async move {
            if let Err(error) = serve(incoming, local, &hub, handler, &counters, changes).await {
                web_sys::console::debug_1(&error);
            }
        });
    }
}

async fn serve(
    incoming: Incoming,
    local: EndpointId,
    hub: &BrowserHubTransport,
    handler: Function,
    counters: &Counters,
    changes: broadcast::Receiver<Change>,
) -> Result<(), JsValue> {
    let connection = incoming
        .accept()
        .map_err(|error| err("accept", &error))?
        .await
        .map_err(|error| err("handshake", &error))?;
    match connection.alpn() {
        alpn if alpn == SIGNAL_ALPN => answer_signal(&connection, local, hub).await,
        alpn if alpn == HTTP_ALPN => {
            let viewers = &counters.viewers;
            viewers.set(viewers.get() + 1);
            let id = counters.last_id.get() + 1;
            counters.last_id.set(id);
            let bytes = Rc::new(Cell::new(0.0));
            counters.connections.borrow_mut().push(Viewer {
                id,
                remote: connection.remote_id(),
                opened_ms: js_sys::Date::now(),
                bytes: Rc::clone(&bytes),
                connection: connection.clone(),
            });
            let tally = Tally {
                all: Rc::clone(&counters.bytes_sent),
                viewer: bytes,
                id,
            };
            // `push_changes` never ends on its own: the connection does.
            tokio::select! {
                biased;
                () = serve_http(&connection, &handler, &tally) => {}
                () = push_changes(&connection, changes) => {}
            }
            counters
                .connections
                .borrow_mut()
                .retain(|viewer| viewer.id != id);
            viewers.set(viewers.get() - 1);
            // Without this the session stays in the hub until its channel
            // times out.
            hub.detach(&connection.remote_id());
            Ok(())
        }
        _ => Err(JsValue::from_str("an unknown ALPN")),
    }
}

/// Answer 1 offer and attach the session. The remote id is the TLS-proven
/// one, never the claim in the envelope.
async fn answer_signal(
    connection: &Connection,
    local: EndpointId,
    hub: &BrowserHubTransport,
) -> Result<(), JsValue> {
    let remote = connection.remote_id();
    let (mut send, mut recv) = connection
        .accept_bi()
        .await
        .map_err(|error| err("accept the signal stream", &error))?;
    let raw = recv
        .read_to_end(MAX_ENVELOPE_BYTES)
        .await
        .map_err(|error| err("read the offer", &error))?;
    let offer: SignalEnvelope =
        serde_json::from_slice(&raw).map_err(|error| err("decode the offer", &error))?;
    let (pending, answer) = browser_answer(local, &offer, &IceServers::default()).await?;
    let encoded = serde_json::to_vec(&answer).map_err(|error| err("encode the answer", &error))?;
    // The answer goes out before the wait: the offerer cannot open the
    // channel until it has the answer.
    send.write_all(&encoded)
        .await
        .map_err(|error| err("send the answer", &error))?;
    send.finish()
        .map_err(|error| err("finish the answer", &error))?;
    pending.complete(hub, remote).await?;
    connection.close(0u32.into(), b"jsep done");
    Ok(())
}

/// 1 unidirectional stream for the life of the connection, with 1 framed
/// [`Change`] per [`Provider::notify`]. It opens at the first change, so a
/// share that never notifies never opens it. It never returns: the caller
/// ends it with the connection.
async fn push_changes(connection: &Connection, mut changes: broadcast::Receiver<Change>) {
    let mut send: Option<SendStream> = None;
    loop {
        let change = match changes.recv().await {
            Ok(change) => change,
            // Some changes are lost: say that something changed.
            Err(broadcast::error::RecvError::Lagged(_)) => Change { paths: vec![] },
            Err(broadcast::error::RecvError::Closed) => break,
        };
        if send.is_none() {
            send = connection.open_uni().await.ok();
        }
        let (Some(stream), Ok(frame)) = (send.as_mut(), encode_head(&change)) else {
            continue;
        };
        if stream.write_all(&frame).await.is_err() {
            break;
        }
    }
    std::future::pending::<()>().await;
}

/// The counters a response body adds to: the provider's, and its viewer's.
#[derive(Debug, Clone)]
struct Tally {
    all: Rc<Cell<f64>>,
    viewer: Rc<Cell<f64>>,
    /// The viewer's id, for the handler.
    id: u32,
}

impl Tally {
    fn add(&self, bytes: f64) {
        self.all.set(self.all.get() + bytes);
        self.viewer.set(self.viewer.get() + bytes);
    }
}

async fn serve_http(connection: &Connection, handler: &Function, tally: &Tally) {
    while let Ok((send, recv)) = connection.accept_bi().await {
        let handler = handler.clone();
        let tally = tally.clone();
        spawn_local(async move {
            let mut send = send;
            match exchange(&handler, &mut send, recv, &tally).await {
                // Let the viewer read the tail before the stream drops.
                Ok(()) if send.finish().is_ok() => {
                    send.stopped().await.ok();
                }
                Ok(()) => {}
                // A drop finishes the stream, and a cut body then looks complete.
                Err(error) => {
                    send.reset(CUT_BODY.into()).ok();
                    web_sys::console::debug_1(&error);
                }
            }
        });
    }
}

async fn exchange(
    handler: &Function,
    send: &mut SendStream,
    mut recv: RecvStream,
    tally: &Tally,
) -> Result<(), JsValue> {
    use wasm_bindgen::JsCast as _;

    let request: RequestHead = read_head(&mut recv)
        .await
        .map_err(|error| err("read the request", &error))?;
    let headers_json = serde_json::to_string(&request.headers)
        .map_err(|error| err("encode the headers", &error))?;
    let arguments = js_sys::Array::of4(
        &JsValue::from_str(&request.method),
        &JsValue::from_str(&request.path),
        &JsValue::from_str(&headers_json),
        &JsValue::from(tally.id),
    );
    let promise: Promise = handler.apply(&JsValue::NULL, &arguments)?.dyn_into()?;
    let reply = JsFuture::from(promise).await?;

    let head = ResponseHead {
        status: status_of(&reply)?,
        headers: headers_of(&reply)?,
    };
    let framed = encode_head(&head).map_err(|error| err("encode the response", &error))?;
    send.write_all(&framed)
        .await
        .map_err(|error| err("send the response", &error))?;

    let body = Reflect::get(&reply, &JsValue::from_str("body"))?;
    if !body.is_null() && !body.is_undefined() {
        pump(&body, send, tally).await?;
    }
    Ok(())
}

/// Copy a `ReadableStream<Uint8Array>` onto the QUIC stream. QUIC flow
/// control paces the reads.
async fn pump(stream: &JsValue, send: &mut SendStream, tally: &Tally) -> Result<(), JsValue> {
    use wasm_bindgen::JsCast as _;

    let reader = call0(stream, "getReader")?;
    loop {
        let chunk = JsFuture::from(call0(&reader, "read")?.dyn_into::<Promise>()?).await?;
        if Reflect::get(&chunk, &JsValue::from_str("done"))?.is_truthy() {
            return Ok(());
        }
        let bytes: Uint8Array = Reflect::get(&chunk, &JsValue::from_str("value"))?.dyn_into()?;
        if let Err(error) = send.write_all(&bytes.to_vec()).await {
            call0(&reader, "cancel").ok();
            return Err(err("send the body", &error));
        }
        tally.add(f64::from(bytes.length()));
    }
}

fn call0(target: &JsValue, method: &str) -> Result<JsValue, JsValue> {
    use wasm_bindgen::JsCast as _;

    let function: Function = Reflect::get(target, &JsValue::from_str(method))?.dyn_into()?;
    function.call0(target)
}

fn status_of(reply: &JsValue) -> Result<u16, JsValue> {
    let status = Reflect::get(reply, &JsValue::from_str("status"))?
        .as_f64()
        .ok_or_else(|| JsValue::from_str("the handler returned no status"))?;
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "checked to be an HTTP status first"
    )]
    if (100.0..=599.0).contains(&status) {
        Ok(status as u16)
    } else {
        Err(JsValue::from_str(
            "the handler returned a status out of range",
        ))
    }
}

fn headers_of(reply: &JsValue) -> Result<Headers, JsValue> {
    let headers = Reflect::get(reply, &JsValue::from_str("headers"))?;
    let json = js_sys::JSON::stringify(&headers)?
        .as_string()
        .unwrap_or_default();
    serde_json::from_str(&json).map_err(|error| err("read the handler headers", &error))
}
