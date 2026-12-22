use habilis_network_iroh_webrtc_transport::iroh_base::RelayUrl;

/// The relays that providers and viewers use: mirrors the habilis-network
/// ladder (`RENDEZVOUS_RELAY_LADDER`) with these hosts, in its order.
///
/// Copied, not imported: that crate is the whole mesh engine, and this list is
/// all that agent-tunnel needs of it. No URL has a trailing-dot host: Safari
/// refuses the certificate of a dotted host, so a browser could reach none.
const RELAY_LADDER: &[&str] = &[
    "https://nyc-relay1.agent-habilis.com/",
    "https://nyc-relay2.agent-habilis.com/",
    "https://slz-relay1.agent-habilis.com/",
    "https://use1-1.relay.n0.iroh.link/",
    "https://usw1-1.relay.n0.iroh.link/",
    "https://euc1-1.relay.n0.iroh.link/",
    "https://aps1-1.relay.n0.iroh.link/",
];

/// The relay ladder (the public relays, nearest first), parsed.
///
/// # Panics
/// Never: each URL is a constant, and a test parses them all.
#[must_use]
pub fn relay_ladder() -> Vec<RelayUrl> {
    RELAY_LADDER.iter().copied().map(parse).collect()
}

/// 1 URL of [`RELAY_LADDER`], parsed.
fn parse(url: &str) -> RelayUrl {
    url.parse()
        .expect("a constant of RELAY_LADDER, which a test parses")
}

#[cfg(test)]
mod tests {
    use super::{RELAY_LADDER, relay_ladder};

    #[test]
    fn every_relay_url_parses() {
        assert_eq!(
            relay_ladder().len(),
            RELAY_LADDER.len(),
            "a URL that does not parse would panic, and none is dropped"
        );
    }

    #[test]
    fn no_relay_host_has_a_trailing_dot() {
        for relay in relay_ladder() {
            let host = relay.host_str().unwrap_or_default();
            assert!(!host.ends_with('.'), "{relay}");
        }
    }
}
