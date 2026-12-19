//! The JSEP exchange, carried over the iroh relay.
//!
//! 1 short connection on [`SIGNAL_ALPN`] carries 1 [`SignalEnvelope`] in each
//! direction, then closes. The data channel that it sets up carries all the
//! HTTP traffic. Adapted from the `chat-webrtc` example of
//! habilis-network-iroh-webrtc-transport.
//!
//! The remote id comes from the TLS-proven connection, never from the
//! envelope: a registry keyed by a claimed id lets a peer take another peer's
//! session.

use std::time::Duration;

use agent_tunnel_proto::SIGNAL_ALPN;
use anyhow::{Context as _, Result, bail};
use habilis_network_iroh_webrtc_transport::iroh::endpoint::Connection;
use habilis_network_iroh_webrtc_transport::iroh::protocol::{AcceptError, ProtocolHandler};
use habilis_network_iroh_webrtc_transport::iroh::{Endpoint, EndpointAddr, EndpointId};
use habilis_network_iroh_webrtc_transport::{
    IceConfig, MAX_ENVELOPE_BYTES, SignalEnvelope, WebRtcHandle, answer_with, offer_with,
};
use tokio::time;

/// Candidate gathering on both sides plus the DTLS/SCTP handshake. A browser
/// spends up to 10 s on vanilla-ICE gathering alone.
const JSEP_DEADLINE: Duration = Duration::from_secs(20);

const SIGNAL_FAILED: u32 = 1;

/// The handler of the signaling protocol: a browser trades its WebRTC offer
/// and answer over a relayed connection, before the data channel opens.
#[derive(Debug, Clone)]
pub struct SignalAcceptor {
    handle: WebRtcHandle,
    local: EndpointId,
    ice: IceConfig,
}

impl SignalAcceptor {
    /// A handler that opens sessions on `handle` for the endpoint `local`,
    /// with the ICE servers of `ice`.
    #[must_use]
    pub fn new(handle: WebRtcHandle, local: EndpointId, ice: IceConfig) -> Self {
        Self { handle, local, ice }
    }
}

impl ProtocolHandler for SignalAcceptor {
    async fn accept(&self, connection: Connection) -> Result<(), AcceptError> {
        let remote = connection.remote_id();
        let handle = self.handle.clone();
        let local = self.local;
        let ice = self.ice.clone();
        // Off the accept future: 2 tabs that connect at once must not wait for
        // each other's gathering.
        tokio::spawn(Box::pin(async move {
            let round = Box::pin(answer_one(&connection, local, remote, &handle, &ice));
            match time::timeout(JSEP_DEADLINE, round).await {
                Ok(Ok(())) => tracing::info!(%remote, "attached a WebRTC session"),
                Ok(Err(error)) => {
                    tracing::warn!(%remote, %error, "the JSEP round failed");
                    connection.close(SIGNAL_FAILED.into(), b"signal failed");
                }
                Err(_elapsed) => {
                    tracing::warn!(%remote, "the JSEP round timed out");
                    connection.close(SIGNAL_FAILED.into(), b"signal timed out");
                }
            }
        }));
        Ok(())
    }
}

async fn answer_one(
    connection: &Connection,
    local: EndpointId,
    remote: EndpointId,
    handle: &WebRtcHandle,
    ice: &IceConfig,
) -> Result<()> {
    let (mut send, mut recv) = connection.accept_bi().await?;
    let raw = recv
        .read_to_end(MAX_ENVELOPE_BYTES)
        .await
        .context("read the offer")?;
    let offer: SignalEnvelope = serde_json::from_slice(&raw).context("decode the offer")?;
    match &offer {
        SignalEnvelope::Offer { .. } => {}
        SignalEnvelope::Answer { .. } => bail!("the peer sent an answer, not an offer"),
        SignalEnvelope::Error { reason, .. } => bail!("the peer reported: {reason}"),
        _ => bail!("the peer sent an envelope that this version does not know"),
    }

    let (pending, answer) = answer_with(local, &offer, ice)
        .await
        .context("build the answer")?;
    // The answer goes out before the wait: the offerer cannot open the
    // channel until it has the answer.
    send.write_all(&serde_json::to_vec(&answer).context("encode the answer")?)
        .await
        .context("write the answer")?;
    send.finish().context("finish the answer stream")?;

    let session = Box::pin(pending.complete(JSEP_DEADLINE))
        .await
        .context("complete the negotiation")?;
    // A reload of the same tab brings a new key, so a second session for 1 id
    // is a real conflict: keep the live one.
    handle
        .attach(remote, session)
        .context("attach the session")?;
    connection.close(0u32.into(), b"jsep done");
    Ok(())
}

/// Offer a session to `provider` and attach it: what a tab does, from a
/// native process. Used by the tests.
///
/// # Errors
/// The dial fails, the provider answers with an error, or the negotiation does
/// not complete.
pub async fn dial(
    endpoint: &Endpoint,
    provider: EndpointAddr,
    local: EndpointId,
    handle: &WebRtcHandle,
    ice: &IceConfig,
) -> Result<EndpointId> {
    let connection = endpoint
        .connect(provider, SIGNAL_ALPN)
        .await
        .context("dial the signal lane")?;
    let remote = connection.remote_id();
    let (mut send, mut recv) = connection
        .open_bi()
        .await
        .context("open the signal stream")?;

    let (pending, offer) = offer_with(local, ice).await.context("build the offer")?;
    send.write_all(&serde_json::to_vec(&offer).context("encode the offer")?)
        .await
        .context("write the offer")?;
    send.finish().context("finish the offer stream")?;

    let raw = recv
        .read_to_end(MAX_ENVELOPE_BYTES)
        .await
        .context("read the answer")?;
    let answer: SignalEnvelope = serde_json::from_slice(&raw).context("decode the answer")?;
    match &answer {
        SignalEnvelope::Answer { .. } => {}
        SignalEnvelope::Offer { .. } => bail!("the provider sent an offer, not an answer"),
        SignalEnvelope::Error { reason, .. } => bail!("the provider refused: {reason}"),
        _ => bail!("the provider sent an envelope that this version does not know"),
    }

    let session = Box::pin(pending.complete(&answer, JSEP_DEADLINE))
        .await
        .context("complete the negotiation")?;
    handle
        .attach(remote, session)
        .context("attach the session")?;
    connection.close(0u32.into(), b"jsep done");
    Ok(remote)
}
