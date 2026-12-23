use std::str;

use habilis_network_iroh_webrtc_transport::iroh_base::{EndpointId, RelayUrl};

use crate::ProtoError;
use crate::checked::{decode_checked, encode_checked};

/// The length of the secret of a pipe, in bytes.
pub const PIPE_TOKEN_LEN: usize = 16;

const PREFIX: &str = "pipe_";
const VERSION: u8 = 1;
const ID_LEN: usize = 32;

/// What a guest needs to take a pipe: the host, its relay, and the secret.
///
/// The secret is there because the relay sees the endpoint id: the id alone
/// must not open the pipe.
#[expect(
    clippy::exhaustive_structs,
    reason = "a wire type: its fields are the protocol"
)]
#[derive(Clone, PartialEq, Eq)]
pub struct PipeTicket {
    /// The endpoint id of the host.
    pub id: EndpointId,
    /// The secret of this pipe.
    pub token: [u8; PIPE_TOKEN_LEN],
    /// The relay to meet the host on.
    pub relay: RelayUrl,
}

impl PipeTicket {
    /// `pipe_`, then `version(1) ‖ id(32) ‖ token(16) ‖ relay(utf8) ‖
    /// crc32(u32 LE)` in base64url with no padding.
    #[must_use]
    pub fn encode(&self) -> String {
        let mut payload = vec![VERSION];
        payload.extend_from_slice(self.id.as_bytes());
        payload.extend_from_slice(&self.token);
        payload.extend_from_slice(self.relay.as_str().as_bytes());
        format!("{PREFIX}{}", encode_checked(payload))
    }

    /// # Errors
    /// The string is not a pipe ticket, has another version, is cut off, or
    /// holds an id or a relay URL that does not parse.
    pub fn decode(encoded: &str) -> Result<Self, ProtoError> {
        let encoded = encoded
            .trim()
            .strip_prefix(PREFIX)
            .ok_or(ProtoError::Ticket(
                "is not of a pipe: one starts with pipe_",
            ))?;
        let payload = decode_checked(encoded)?;
        let (&version, rest) = payload
            .split_first()
            .ok_or(ProtoError::Ticket("is empty"))?;
        if version != VERSION {
            return Err(ProtoError::TicketVersion {
                found: version,
                expected: VERSION,
            });
        }
        let truncated = ProtoError::Ticket("is truncated");
        let Some((id, rest)) = rest.split_first_chunk::<ID_LEN>() else {
            return Err(truncated);
        };
        let Some((token, relay)) = rest.split_first_chunk::<PIPE_TOKEN_LEN>() else {
            return Err(truncated);
        };
        let id = EndpointId::from_bytes(id)
            .map_err(|_| ProtoError::Ticket("holds an invalid endpoint id"))?;
        let relay = str::from_utf8(relay)
            .map_err(|_| ProtoError::Ticket("holds a relay URL that is not UTF-8"))?;
        let relay = relay
            .parse()
            .map_err(|_| ProtoError::Ticket("holds an invalid relay URL"))?;
        Ok(Self {
            id,
            token: *token,
            relay,
        })
    }
}

/// Without the token: a ticket in a log must not open the pipe.
impl std::fmt::Debug for PipeTicket {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("PipeTicket")
            .field("id", &self.id)
            .field("relay", &self.relay)
            .finish_non_exhaustive()
    }
}

#[cfg(test)]
mod tests {
    use anyhow::Result;
    use habilis_network_iroh_webrtc_transport::iroh_base::SecretKey;

    use super::{PIPE_TOKEN_LEN, PipeTicket, ProtoError};
    use crate::Ticket;

    fn ticket() -> Result<PipeTicket> {
        Ok(PipeTicket {
            id: SecretKey::from_bytes(&[7; 32]).public(),
            token: [9; PIPE_TOKEN_LEN],
            relay: "https://relay.example.com/".parse()?,
        })
    }

    #[test]
    fn a_pipe_ticket_round_trips() -> Result<()> {
        let ticket = ticket()?;
        let encoded = ticket.encode();
        assert!(encoded.starts_with("pipe_"), "{encoded} says what it is");
        assert_eq!(
            PipeTicket::decode(&format!(" {encoded}\n"))?,
            ticket,
            "the guest reads the same host, token and relay, spaces around it or not"
        );
        Ok(())
    }

    #[test]
    fn a_pipe_ticket_cut_anywhere_is_refused() -> Result<()> {
        let encoded = ticket()?.encode();
        for end in 0..encoded.len() {
            assert!(
                PipeTicket::decode(&encoded[..end]).is_err(),
                "the first {end} characters are not a ticket"
            );
        }
        Ok(())
    }

    #[test]
    fn a_share_ticket_is_not_a_pipe_ticket() -> Result<()> {
        let pipe = ticket()?;
        let share = Ticket {
            id: pipe.id,
            relay: Some(pipe.relay.clone()),
        };
        let refused = PipeTicket::decode(&share.encode());
        assert!(
            matches!(refused, Err(ProtoError::Ticket(reason)) if reason.contains("pipe_")),
            "the refusal says what a pipe ticket looks like"
        );
        assert!(
            Ticket::decode(&pipe.encode()).is_err(),
            "a pipe ticket does not open as a share"
        );
        Ok(())
    }

    #[test]
    fn the_token_is_not_in_the_debug_text() -> Result<()> {
        let text = format!("{:?}", ticket()?);
        assert!(!text.contains("token"), "{text} can go in a log");
        Ok(())
    }
}
