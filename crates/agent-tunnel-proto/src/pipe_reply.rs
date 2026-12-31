use serde::{Deserialize, Serialize};

/// The answer of a host to a [`PipeHello`](crate::PipeHello).
#[expect(
    clippy::exhaustive_enums,
    reason = "a wire type: another answer is another version of the protocol"
)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PipeReply {
    /// The pipe is the guest's: its bytes follow.
    Accepted,
    /// The token is not the one of the ticket.
    WrongToken,
    /// Another guest has the pipe.
    Taken,
    /// The host has a pipe with other directions.
    WrongMode,
}
