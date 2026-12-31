use habilis_network_iroh_webrtc_transport::iroh_base::RelayUrl;

/// The relays that providers and viewers use: the hosts of the
/// habilis-network list (`DEFAULT_RELAY_LIST`).
///
/// The order carries no meaning for the endpoint: iroh homes on the relay of
/// its map with the lowest latency, and keeps that home until another one is
/// faster by a third. A viewer whose ticket names a relay has only that one in
/// its map, so it meets the provider there.
///
/// Copied, not imported: that crate is the whole mesh engine, and this list is
/// all that agent-tunnel needs of it. No URL has a trailing-dot host: Safari
/// refuses the certificate of a dotted host, so a browser could reach none.
const RELAY_LIST: &[&str] = &[
    "https://nyc-relay1.agent-habilis.com/",
    "https://ams-relay1.agent-habilis.com/",
    "https://sfo-relay1.agent-habilis.com/",
];

/// The relay list (our public relays), parsed.
///
/// # Panics
/// Never: each URL is a constant, and a test parses them all.
#[must_use]
pub fn relay_list() -> Vec<RelayUrl> {
    RELAY_LIST.iter().copied().map(parse).collect()
}

/// 1 URL of [`RELAY_LIST`], parsed.
fn parse(url: &str) -> RelayUrl {
    url.parse()
        .expect("a constant of RELAY_LIST, which a test parses")
}

#[cfg(test)]
mod tests {
    use super::{RELAY_LIST, relay_list};

    #[test]
    fn every_relay_url_parses() {
        assert_eq!(
            relay_list().len(),
            RELAY_LIST.len(),
            "a URL that does not parse would panic, and none is dropped"
        );
    }

    #[test]
    fn no_relay_host_has_a_trailing_dot() {
        for relay in relay_list() {
            let host = relay.host_str().unwrap_or_default();
            assert!(!host.ends_with('.'), "{relay}");
        }
    }
}
