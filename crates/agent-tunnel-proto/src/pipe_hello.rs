use serde::{Deserialize, Serialize};

use crate::{PIPE_TOKEN_LEN, PipeMode};

/// What a guest sends first on the stream of a pipe, framed as a head.
///
/// The host answers with a [`PipeReply`](crate::PipeReply). The raw bytes of
/// the pipe follow in each direction.
///
/// At the end, each side opens a unidirectional stream and writes 1 byte, its
/// verdict: the exit status of its command, or 0. It does so only after it has
/// written every byte it received, so a verdict of 0 is also the receipt.
#[expect(
    clippy::exhaustive_structs,
    reason = "a wire type: its fields are the protocol"
)]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PipeHello {
    /// The token of the ticket.
    pub token: [u8; PIPE_TOKEN_LEN],
    /// The directions that the guest expects.
    pub mode: PipeMode,
}
