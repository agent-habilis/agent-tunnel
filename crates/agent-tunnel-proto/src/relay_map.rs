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

#[cfg(test)]
mod tests {
    use habilis_network_iroh_webrtc_transport::iroh::RelayUrl;
    use habilis_network_iroh_webrtc_transport::ladder_relay_configs;

    use super::relay_map;

    #[test]
    fn no_relay_gives_the_default_ladder_of_habilis_network() {
        let ladder = ladder_relay_configs();
        let map = relay_map(None);
        assert!(!ladder.is_empty(), "habilis-network has a default ladder");
        assert_eq!(map.len(), ladder.len(), "no own rung is added or dropped");
        for rung in ladder {
            let config = map
                .get(&rung.url)
                .expect("each rung of the ladder is in the map");
            assert_eq!(
                config.quic, rung.quic,
                "{} keeps the QUIC address discovery of its rung",
                rung.url
            );
        }
    }

    #[test]
    fn a_named_relay_gives_that_relay_alone() {
        let url: RelayUrl = "https://relay.example.test/"
            .parse()
            .expect("the URL of this test is a valid relay URL");
        let map = relay_map(Some(url.clone()));
        assert_eq!(map.len(), 1, "a named relay is the only relay");
        assert!(map.get(&url).is_some(), "the map holds the named relay");
    }
}
