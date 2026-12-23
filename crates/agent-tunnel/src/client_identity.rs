//! The name and version that a provider sends to our own relays.
//!
//! The relay counts its clients by application: `agent-tunnel`, `agent-gossip`,
//! and so on. The identity goes as the `User-Agent` of the `WebSocket` upgrade of
//! a relay connection. habilis-network owns the rule that picks the relays: only
//! `https` relays under `agent-habilis.com` get it, so the n0 relays and a custom
//! `--relay` see no header. `DO_NOT_TRACK` opts out. The browser client sends
//! nothing, because a browser cannot set that header.

use habilis_network_iroh_webrtc_transport::{ClientIdentity, set_client_identity};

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

/// Give habilis-network the identity of this process.
///
/// It comes from the package version and `DO_NOT_TRACK`. Call it once, before
/// the first endpoint is built. A 2nd call keeps the 1st identity:
/// habilis-network stores it once and logs the 2nd at debug level.
pub fn install() {
    let do_not_track = std::env::var("DO_NOT_TRACK").ok();
    let identity = client_identity(env!("CARGO_PKG_VERSION"), do_not_track.as_deref());
    if let Some(identity) = identity {
        set_client_identity(identity);
    } else {
        tracing::debug!("no client identity is sent to our relays");
    }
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
    use super::client_identity;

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
    fn a_second_install_does_not_panic() {
        super::install();
        super::install();
    }
}
