//! The endpoint of a pipe: iroh's own transports, and no WebRTC.

use std::time::Duration;

use habilis_network_iroh_webrtc_transport::iroh::endpoint::{
    IdleTimeout, QuicTransportConfig, VarInt, presets,
};
use habilis_network_iroh_webrtc_transport::iroh::{Endpoint, RelayMode, RelayUrl};
use tokio::time;

use super::PipeError;
use crate::client_identity::{process_identity, relay_map};
use crate::provider::Reach;

/// A silent pipe stays open: a chat can be quiet for hours.
const KEEP_ALIVE: Duration = Duration::from_secs(5);

/// A peer that is gone without a word is an error after this long.
const MAX_IDLE_MS: u32 = 30_000;

/// The end of the connection must reach the peer, but not hold the process.
const CLOSE_TIMEOUT: Duration = Duration::from_secs(3);

/// Bind an endpoint that accepts `alpns`.
///
/// It does not publish its address: a ticket holds the relay.
pub(super) async fn bind(reach: Reach, alpns: Vec<Vec<u8>>) -> Result<Endpoint, PipeError> {
    let transport = QuicTransportConfig::builder()
        .keep_alive_interval(KEEP_ALIVE)
        .max_idle_timeout(Some(IdleTimeout::from(VarInt::from_u32(MAX_IDLE_MS))))
        .build();
    let relays = match reach {
        Reach::Local => RelayMode::Disabled,
        Reach::Internet { relays } => {
            let relays: Vec<RelayUrl> = relays;
            RelayMode::Custom(relay_map(relays, process_identity().as_ref()))
        }
    };
    let endpoint: Endpoint = Endpoint::builder(presets::Minimal)
        .transport_config(transport)
        .relay_mode(relays)
        .alpns(alpns)
        .bind()
        .await?;
    Ok(endpoint)
}

/// Close the endpoint, and give the peer the time to hear of it.
pub(super) async fn close(endpoint: &Endpoint) {
    if time::timeout(CLOSE_TIMEOUT, endpoint.close())
        .await
        .is_err()
    {
        tracing::debug!("the endpoint of the pipe did not close in time");
    }
}
