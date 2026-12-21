//! The name and version that a provider sends to our own relays.
//!
//! The relay counts its clients by application: `agent-tunnel`, `agent-gossip`,
//! and so on. The identity goes as the `User-Agent` of the `WebSocket` upgrade of
//! a relay connection, and only to a relay under `agent-habilis.com`: the n0
//! relays and a custom `--relay` see no header. `DO_NOT_TRACK` opts out. The
//! browser client sends nothing, because a browser cannot set that header.

use habilis_network_iroh_webrtc_transport::iroh::{
    ClientIdentity, RelayConfig, RelayMap, RelayUrl,
};

/// The domain of the relays that get the identity.
const OUR_RELAY_DOMAIN: &str = "agent-habilis.com";

/// The identity of this build, or `None` to send nothing.
///
/// `None` when `DO_NOT_TRACK` is set to anything but an empty value, `0` or
/// `false`, or the version is not a plain `major.minor.patch` (a prerelease
/// such as `0.2.0-rc.1`). Nothing fails then.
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

/// Whether `url` is an `https` URL whose host is `agent-habilis.com` or a
/// subdomain of it. A trailing dot and the case of the host do not matter. A
/// plain `http` relay never gets the identity.
#[must_use]
pub fn is_our_relay(url: &RelayUrl) -> bool {
    if url.scheme() != "https" {
        return false;
    }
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
pub fn relay_map(
    urls: impl IntoIterator<Item = RelayUrl>,
    identity: Option<&ClientIdentity>,
) -> RelayMap {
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

/// The rule of agent-gossip, so `DO_NOT_TRACK` means the same in every app: a
/// value counts when it is non-empty after trimming and is not `0` or `false`
/// (in any case), so `DO_NOT_TRACK=""` and `DO_NOT_TRACK=false` still send.
fn is_truthy(value: &str) -> bool {
    let value = value.trim();
    !value.is_empty() && value != "0" && !value.eq_ignore_ascii_case("false")
}

#[cfg(test)]
mod tests {
    use super::{RelayUrl, client_identity, is_our_relay, relay_map};

    fn url(text: &str) -> RelayUrl {
        text.parse()
            .expect("each URL of these tests is a valid relay URL")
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
        assert!(
            client_identity("0.2.0-rc.1", None).is_none(),
            "a prerelease is not counted as the app"
        );
    }

    #[test]
    fn do_not_track_sends_nothing() {
        for value in [
            "1", "true", "yes", "TRUE", "Yes", "on", "y", "2", " 1", " yes ",
        ] {
            assert!(
                client_identity("0.2.0", Some(value)).is_none(),
                "DO_NOT_TRACK={value} must stop the identity"
            );
        }
        for value in ["0", "false", "FALSE", "False", "", "  "] {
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
            assert!(
                is_our_relay(&url(ours)),
                "{ours} is under agent-habilis.com, over https"
            );
        }
        for other in [
            "https://evil-agent-habilis.com/",
            "https://agent-habilis.com.evil.net/",
            "http://nyc-relay1.agent-habilis.com/",
            "http://agent-habilis.com:3340/",
            "https://nyc-relay2.habilis.network/",
            "https://use1-1.relay.n0.iroh.link/",
            "http://127.0.0.1:3340/",
        ] {
            assert!(
                !is_our_relay(&url(other)),
                "{other} is not ours: it gets no identity"
            );
        }
    }

    #[test]
    fn only_our_relays_get_the_identity() {
        let identity = client_identity("0.2.0", None)
            .expect("a release version with no DO_NOT_TRACK has an identity");
        let ours = url("https://nyc-relay1.agent-habilis.com/");
        let n0 = url("https://use1-1.relay.n0.iroh.link/");
        let map = relay_map(vec![ours.clone(), n0.clone()], Some(&identity));
        let sent = |relay: &RelayUrl| {
            let config = map.get(relay).expect("the map has each relay it was given");
            config.client_identity.clone()
        };
        assert_eq!(
            sent(&ours),
            Some(identity),
            "our relays count clients by app, from this identity"
        );
        assert_eq!(sent(&n0), None, "an n0 relay gets nothing");

        let bare = relay_map(vec![ours.clone()], None);
        let config = bare
            .get(&ours)
            .expect("the map has each relay it was given");
        assert_eq!(
            config.client_identity, None,
            "no identity, nothing sent: DO_NOT_TRACK or a prerelease"
        );
    }
}
