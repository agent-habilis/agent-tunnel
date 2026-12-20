use agent_tunnel_proto::{SIGNAL_ALPN, Ticket};
use habilis_network_iroh_webrtc_transport::iroh::{Endpoint, EndpointAddr, EndpointId};
use habilis_network_iroh_webrtc_transport::{
    BrowserHubTransport, IceServers, MAX_ENVELOPE_BYTES, SignalEnvelope, browser_offer,
};
use wasm_bindgen::JsValue;

pub(crate) fn provider_addr(ticket: &Ticket) -> EndpointAddr {
    let address = EndpointAddr::new(ticket.id);
    match ticket.relay.clone() {
        Some(url) => address.with_relay_url(url),
        None => address,
    }
}

/// Swap 1 envelope in each direction over the relay, and attach the session
/// to `hub`. Returns the TLS-proven id of the provider.
///
/// Vanilla ICE: the candidates are in the SDP, so the gathering ends before
/// the offer goes out. This takes some seconds.
pub(crate) async fn negotiate(
    signal: &Endpoint,
    ticket: &Ticket,
    local: EndpointId,
    hub: &BrowserHubTransport,
) -> Result<EndpointId, JsValue> {
    let connection = signal
        .connect(provider_addr(ticket), SIGNAL_ALPN)
        .await
        .map_err(|error| crate::err("dial the signal lane", &error))?;
    let remote = connection.remote_id();
    let (mut send, mut recv) = connection
        .open_bi()
        .await
        .map_err(|error| crate::err("open the signal stream", &error))?;

    let (pending, offer) = browser_offer(local, &IceServers::default()).await?;
    let encoded =
        serde_json::to_vec(&offer).map_err(|error| crate::err("encode the offer", &error))?;
    send.write_all(&encoded)
        .await
        .map_err(|error| crate::err("send the offer", &error))?;
    send.finish()
        .map_err(|error| crate::err("finish the offer", &error))?;

    let raw = recv
        .read_to_end(MAX_ENVELOPE_BYTES)
        .await
        .map_err(|error| crate::err("read the answer", &error))?;
    let answer: SignalEnvelope =
        serde_json::from_slice(&raw).map_err(|error| crate::err("decode the answer", &error))?;
    match &answer {
        SignalEnvelope::Answer { .. } => {}
        SignalEnvelope::Error { reason, .. } => {
            return Err(JsValue::from_str(&format!(
                "the provider refused: {reason}"
            )));
        }
        SignalEnvelope::Offer { .. } | _ => {
            return Err(JsValue::from_str("the provider sent no answer"));
        }
    }

    let session = pending.complete(hub, &answer).await?;
    if session.remote != remote {
        return Err(JsValue::from_str(
            "the answer came from another endpoint than the connection",
        ));
    }
    connection.close(0u32.into(), b"jsep done");
    Ok(remote)
}
