use habilis_network_iroh_webrtc_transport::iroh::{RelayMap, RelayUrl};
use habilis_network_iroh_webrtc_transport::{ladder_relay_configs, relay_config};

/// The relays of an endpoint: the default ladder of habilis-network, or the 1
/// relay that a user or a ticket names, with the QUIC address discovery that
/// habilis-network sets for each.
#[must_use]
pub fn relay_map(relay: Option<RelayUrl>) -> RelayMap {
    relay.map_or_else(
        || ladder_relay_configs().iter().cloned().collect(),
        |url| RelayMap::from_iter([relay_config(&url)]),
    )
}
