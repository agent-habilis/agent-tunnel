//! The name and version that a provider sends to our own relays.
//!
//! The relay counts its clients by application: `agent-tunnel`, `agent-gossip`,
//! and so on. The identity goes as the `User-Agent` of the `WebSocket` upgrade of
//! a relay connection, and only to a relay under `agent-habilis.com`: the n0
//! relays and a custom `--relay` see no header. `DO_NOT_TRACK` opts out. The
//! browser client sends nothing, because a browser cannot set that header.

use habilis_network_iroh_webrtc_transport::iroh::{RelayConfig, RelayMap, RelayUrl};
use iroh_relay::ClientIdentity;

/// The domain of the relays that get the identity.
const OUR_RELAY_DOMAIN: &str = "agent-habilis.com";

/// The identity of this build, or `None` when `DO_NOT_TRACK` is set to a truthy
/// value (`1`, `true`, `yes`, in any case) or the version is not a plain
/// `major.minor.patch` (a prerelease such as `0.2.0-rc.1`). Nothing is sent
/// then, and nothing fails.
#[must_use]
pub fn client_identity(version: &str, do_not_track: Option<&str>) -> Option<ClientIdentity> {
    if do_not_track.is_some_and(is_truthy) {
        return None;
    }
    ClientIdentity::new("agent-tunnel", version).ok()
}

/// The identity of this process, from its package version and `DO_NOT_TRACK`.
#[must_use]
pub fn process_identity() -> Option<ClientIdentity> {
    let do_not_track = std::env::var("DO_NOT_TRACK").ok();
    let identity = client_identity(env!("CARGO_PKG_VERSION"), do_not_track.as_deref());
    if identity.is_none() {
        tracing::debug!("no client identity is sent to our relays");
    }
    identity
}

/// Whether the host of `url` is `agent-habilis.com` or a subdomain of it. A
/// trailing dot and the case of the host do not matter.
#[must_use]
pub fn is_our_relay(url: &RelayUrl) -> bool {
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    host == OUR_RELAY_DOMAIN
        || host
            .strip_suffix(OUR_RELAY_DOMAIN)
            .is_some_and(|rest| rest.ends_with('.'))
}

/// The relay map of `urls`, with `identity` on each relay of ours.
#[must_use]
pub fn relay_map(urls: Vec<RelayUrl>, identity: Option<&ClientIdentity>) -> RelayMap {
    urls.into_iter()
        .map(|url| {
            let ours = is_our_relay(&url);
            let config = RelayConfig::from(url);
            match identity {
                Some(identity) if ours => config.with_client_identity(identity.clone()),
                Some(_) | None => config,
            }
        })
        .collect()
}

fn is_truthy(value: &str) -> bool {
    ["1", "true", "yes"]
        .iter()
        .any(|truthy| value.eq_ignore_ascii_case(truthy))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(text: &str) -> RelayUrl {
        text.parse().expect("a relay URL")
    }

    #[test]
    fn the_package_version_is_a_valid_identity() {
        assert!(
            client_identity(env!("CARGO_PKG_VERSION"), None).is_some(),
            "a release build must identify itself"
        );
    }

    #[test]
    fn a_prerelease_version_sends_nothing() {
        assert!(client_identity("0.2.0-rc.1", None).is_none());
    }

    #[test]
    fn do_not_track_sends_nothing() {
        for value in ["1", "true", "yes", "TRUE", "Yes"] {
            assert!(
                client_identity("0.2.0", Some(value)).is_none(),
                "DO_NOT_TRACK={value} must stop the identity"
            );
        }
        for value in ["0", "false", ""] {
            assert!(
                client_identity("0.2.0", Some(value)).is_some(),
                "DO_NOT_TRACK={value:?} must not stop the identity"
            );
        }
    }

    #[test]
    fn our_relays_are_agent_habilis_com_and_its_subdomains() {
        for ours in [
            "https://agent-habilis.com/",
            "https://nyc-relay1.agent-habilis.com/",
            "https://NYC-Relay1.Agent-Habilis.com/",
            "https://a.b.agent-habilis.com./",
        ] {
            assert!(is_our_relay(&url(ours)), "{ours}");
        }
        for other in [
            "https://evil-agent-habilis.com/",
            "https://agent-habilis.com.evil.net/",
            "https://nyc-relay2.habilis.network/",
            "https://use1-1.relay.n0.iroh.link/",
            "http://127.0.0.1:3340/",
        ] {
            assert!(!is_our_relay(&url(other)), "{other}");
        }
    }

    #[test]
    fn only_our_relays_get_the_identity() {
        let identity = client_identity("0.2.0", None).expect("an identity");
        let ours = url("https://nyc-relay1.agent-habilis.com/");
        let n0 = url("https://use1-1.relay.n0.iroh.link/");
        let map = relay_map(vec![ours.clone(), n0.clone()], Some(&identity));
        let sent = |relay: &RelayUrl| map.get(relay).expect("in the map").client_identity.clone();
        assert_eq!(sent(&ours), Some(identity));
        assert_eq!(sent(&n0), None);

        let bare = relay_map(vec![ours.clone()], None);
        assert_eq!(bare.get(&ours).expect("in the map").client_identity, None);
    }
}
