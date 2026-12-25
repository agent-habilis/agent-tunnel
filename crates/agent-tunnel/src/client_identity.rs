//! The name and version that a provider sends to our own relays.
//!
//! The relay counts its clients by application: `agent-tunnel`, `agent-gossip`,
//! and so on. The transport crate owns the rule: the identity goes as the auth
//! token of a relay connection, with the version of habilis-network, and only
//! to a relay under `agent-habilis.com`. A custom `--relay` of another host gets
//! nothing. `DO_NOT_TRACK` opts out.

use std::ffi::OsString;
use std::sync::Once;

use habilis_network_iroh_webrtc_transport as transport;
use habilis_network_iroh_webrtc_transport::ClientIdentity;
use habilis_network_iroh_webrtc_transport::iroh::{RelayConfig, RelayMap, RelayUrl};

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

/// The text of the `DO_NOT_TRACK` variable. A value that is not valid Unicode
/// is still set, so it keeps a lossy text, which opts out.
fn do_not_track_text(value: Option<OsString>) -> Option<String> {
    value.map(|value| value.to_string_lossy().into_owned())
}

/// Set the identity of this process, from its package version and
/// `DO_NOT_TRACK`. Only the first call does it.
fn register_client_identity() {
    static REGISTERED: Once = Once::new();
    REGISTERED.call_once(|| {
        let do_not_track = do_not_track_text(std::env::var_os("DO_NOT_TRACK"));
        let identity = client_identity(env!("CARGO_PKG_VERSION"), do_not_track.as_deref());
        if let Some(identity) = identity {
            transport::set_client_identity(identity);
        } else {
            tracing::debug!("no client identity is sent to our relays");
        }
    });
}

/// The relay map of `urls`, with the identity of this process on each relay of
/// ours.
#[must_use]
pub fn relay_map(urls: impl IntoIterator<Item = RelayUrl>) -> RelayMap {
    register_client_identity();
    urls.into_iter()
        .map(|url| transport::with_client_identity(RelayConfig::from(url)))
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
    use super::{RelayUrl, client_identity, relay_map, transport};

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

    #[cfg(unix)]
    #[test]
    fn a_do_not_track_that_is_not_unicode_sends_nothing() {
        use std::ffi::OsStr;
        use std::os::unix::ffi::OsStrExt as _;

        let value = OsStr::from_bytes(b"\xff").to_os_string();
        let do_not_track = super::do_not_track_text(Some(value));
        assert!(
            client_identity("0.2.0", do_not_track.as_deref()).is_none(),
            "a DO_NOT_TRACK that is not valid Unicode is set, so it must stop the identity"
        );
    }

    #[test]
    fn only_our_relays_get_the_identity() {
        // The first identity of a process stays, so `DO_NOT_TRACK` of the
        // machine that runs the test does not matter.
        let identity = client_identity("0.2.0", None)
            .expect("a release version with no DO_NOT_TRACK has an identity");
        transport::set_client_identity(identity);
        let ours = url("https://nyc-relay1.agent-habilis.com/");
        let other = url("https://relay.example/");
        let map = relay_map(vec![ours.clone(), other.clone()]);
        let sent = |relay: &RelayUrl| {
            let config = map.get(relay).expect("the map has each relay it was given");
            config.auth_token.clone()
        };
        let token = sent(&ours).expect("our relay gets the identity");
        assert!(
            token.starts_with("agent-tunnel/0.2.0 habilis-network/"),
            "our relays count clients by app and engine, from this token: {token}"
        );
        assert_eq!(sent(&other), None, "a relay that is not ours gets nothing");
    }
}
