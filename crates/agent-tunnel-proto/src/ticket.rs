use std::str;

use data_encoding::BASE64URL_NOPAD;
use habilis_network_iroh_webrtc_transport::iroh_base::{EndpointId, RelayUrl};

use crate::ProtoError;

/// What a browser needs to reach the provider: its endpoint id and 1 relay to
/// meet it on.
///
/// No IP addresses: a browser cannot dial one, and they would only make the
/// string longer. The relay is in the ticket so that the tab does not need a
/// DNS lookup before it can dial.
#[expect(
    clippy::exhaustive_structs,
    reason = "a wire type: its fields are the protocol, and the native provider and the wasm client both build it"
)]
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ticket {
    /// The endpoint id of the provider.
    pub id: EndpointId,
    /// The relay to meet the provider on, if it has one.
    pub relay: Option<RelayUrl>,
}

/// Bumped only on a breaking change to the payload, so an old peer reports a
/// new ticket instead of misreading it.
const TICKET_VERSION: u8 = 1;
const ID_LEN: usize = 32;
const RELAY_LEN_LEN: usize = 2;
const CHECKSUM_LEN: usize = 4;

/// `payload ‖ crc32(payload)(u32 LE)`, in base64url with no padding.
///
/// The checksum is there for a typo or a cut-off paste, not for security.
fn encode_checked(mut payload: Vec<u8>) -> String {
    let checksum = crc32fast::hash(&payload);
    payload.extend_from_slice(&checksum.to_le_bytes());
    BASE64URL_NOPAD.encode(&payload)
}

/// The payload of [`encode_checked`], with its checksum verified.
fn decode_checked(encoded: &str) -> Result<Vec<u8>, ProtoError> {
    let mut payload = BASE64URL_NOPAD
        .decode(encoded.as_bytes())
        .map_err(|_| ProtoError::Ticket("is not valid base64url"))?;
    let checksum = payload
        .len()
        .checked_sub(CHECKSUM_LEN)
        .map(|end| payload.split_off(end))
        .ok_or(ProtoError::Ticket("is truncated"))?;
    if checksum != crc32fast::hash(&payload).to_le_bytes() {
        return Err(ProtoError::Ticket("has a typo or is cut off"));
    }
    Ok(payload)
}

impl Ticket {
    /// `version(1) ‖ id(32) ‖ relay_len(u16 LE) ‖ relay(utf8) ‖ crc32(u32 LE)`,
    /// in base64url with no padding.
    ///
    /// The alphabet has no `/`, `+` or `=`, so the ticket is safe as 1 URL
    /// path segment. The version byte makes the first character a letter, so
    /// a ticket never starts with `-`, as an option does, or with `_`, as
    /// `/share/_site/` does.
    ///
    /// # Panics
    /// Never: the relay length is clamped to `u16` first.
    #[must_use]
    pub fn encode(&self) -> String {
        let relay = self
            .relay
            .as_ref()
            .map(ToString::to_string)
            .unwrap_or_default();
        let relay = &relay.as_bytes()[..relay.len().min(u16::MAX as usize)];
        let relay_len = u16::try_from(relay.len()).expect("clamped to u16 above");
        let mut payload = Vec::with_capacity(1 + ID_LEN + RELAY_LEN_LEN + relay.len());
        payload.push(TICKET_VERSION);
        payload.extend_from_slice(self.id.as_bytes());
        payload.extend_from_slice(&relay_len.to_le_bytes());
        payload.extend_from_slice(relay);
        encode_checked(payload)
    }

    /// # Errors
    /// The string is not base64url, fails its checksum, has another version, is
    /// truncated, or holds an id or a relay URL that does not parse.
    ///
    /// # Panics
    /// Never: each split is checked against the length first.
    pub fn decode(encoded: &str) -> Result<Self, ProtoError> {
        let payload = decode_checked(encoded.trim())?;

        let (&version, rest) = payload
            .split_first()
            .ok_or(ProtoError::Ticket("is empty"))?;
        if version != TICKET_VERSION {
            return Err(ProtoError::TicketVersion {
                found: version,
                expected: TICKET_VERSION,
            });
        }
        if rest.len() < ID_LEN + RELAY_LEN_LEN {
            return Err(ProtoError::Ticket("is truncated"));
        }

        let (id_bytes, rest) = rest.split_at(ID_LEN);
        let id_bytes: [u8; ID_LEN] = id_bytes.try_into().expect("split at ID_LEN");
        let id = EndpointId::from_bytes(&id_bytes)
            .map_err(|_| ProtoError::Ticket("holds an invalid endpoint id"))?;

        let (len_bytes, relay_bytes) = rest.split_at(RELAY_LEN_LEN);
        let relay_len =
            u16::from_le_bytes(len_bytes.try_into().expect("split at RELAY_LEN_LEN")) as usize;
        if relay_bytes.len() != relay_len {
            return Err(ProtoError::Ticket(
                "has a relay length that does not match its bytes",
            ));
        }
        let relay = if relay_len == 0 {
            None
        } else {
            let text = str::from_utf8(relay_bytes)
                .map_err(|_| ProtoError::Ticket("holds a relay URL that is not UTF-8"))?;
            Some(
                text.parse()
                    .map_err(|_| ProtoError::Ticket("holds an invalid relay URL"))?,
            )
        };

        Ok(Self { id, relay })
    }
}

#[cfg(test)]
mod tests {
    use anyhow::{Context as _, Result};
    use habilis_network_iroh_webrtc_transport::iroh_base::SecretKey;

    use super::{EndpointId, ProtoError, Ticket, encode_checked};

    fn id() -> EndpointId {
        SecretKey::from_bytes(&[7; 32]).public()
    }

    #[test]
    fn a_ticket_with_a_relay_round_trips() -> Result<()> {
        let ticket = Ticket {
            id: id(),
            relay: Some("https://relay.example.com./".parse()?),
        };
        assert_eq!(
            Ticket::decode(&ticket.encode())?,
            ticket,
            "the viewer reads the same id and relay from the link"
        );
        Ok(())
    }

    #[test]
    fn a_ticket_without_a_relay_round_trips() -> Result<()> {
        let ticket = Ticket {
            id: id(),
            relay: None,
        };
        assert_eq!(
            Ticket::decode(&ticket.encode())?,
            ticket,
            "a link with no relay reads back with none"
        );
        Ok(())
    }

    #[test]
    fn a_ticket_is_one_url_path_segment() -> Result<()> {
        let encoded = Ticket {
            id: id(),
            relay: Some("https://relay.example.com./".parse()?),
        }
        .encode();
        assert!(
            encoded
                .chars()
                .all(|char| char.is_ascii_alphanumeric() || char == '-' || char == '_'),
            "{encoded} needs no escape in a URL path"
        );
        assert!(
            encoded.starts_with('A'),
            "{encoded} cannot read as an option or as the `_site` prefix"
        );
        Ok(())
    }

    #[test]
    fn a_changed_character_fails_the_checksum() -> Result<()> {
        let mut encoded = Ticket {
            id: id(),
            relay: None,
        }
        .encode();
        let last = encoded.pop().context("a ticket is never empty")?;
        encoded.push(if last == '2' { '3' } else { '2' });
        let refused = Ticket::decode(&encoded);
        assert!(
            matches!(refused, Err(ProtoError::Ticket("has a typo or is cut off"))),
            "a typo in a pasted link is caught, got {refused:?}"
        );
        Ok(())
    }

    #[test]
    fn a_ticket_cut_anywhere_is_refused() {
        let encoded = Ticket {
            id: id(),
            relay: None,
        }
        .encode();
        for end in 0..encoded.len() {
            assert!(
                Ticket::decode(&encoded[..end]).is_err(),
                "the first {end} characters are not a ticket"
            );
        }
    }

    #[test]
    fn another_version_is_reported() {
        let mut payload = vec![9];
        payload.extend_from_slice(id().as_bytes());
        payload.extend_from_slice(&0u16.to_le_bytes());
        let encoded = encode_checked(payload);
        let refused = Ticket::decode(&encoded);
        assert!(
            matches!(
                refused,
                Err(ProtoError::TicketVersion {
                    found: 9,
                    expected: 1
                })
            ),
            "a link from a newer build names its version, got {refused:?}"
        );
    }
}
