use habilis_network_iroh_webrtc_transport::iroh::endpoint::ReadExactError;

/// A failure to read a ticket or a head off the wire.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum ProtoError {
    /// The ticket is not valid; the text says what is wrong with it.
    #[error("the ticket {0}")]
    Ticket(&'static str),
    /// The ticket has a version that this build does not read.
    #[error("the ticket has version {found}, this build reads version {expected}")]
    TicketVersion {
        /// The version in the ticket.
        found: u8,
        /// The version this build reads.
        expected: u8,
    },
    /// The head is larger than [`MAX_HEAD_LEN`](crate::MAX_HEAD_LEN).
    #[error("a head of {len} bytes is over the limit of {max} bytes")]
    HeadTooLong {
        /// The length of the head, in bytes.
        len: usize,
        /// The limit, in bytes.
        max: usize,
    },
    /// The head is not the JSON of the expected type.
    #[error("the head is not valid: {0}")]
    HeadDecode(#[from] serde_json::Error),
    /// The stream ended or failed before the whole head arrived.
    #[error("the head did not arrive: {0}")]
    HeadRead(#[from] ReadExactError),
}
