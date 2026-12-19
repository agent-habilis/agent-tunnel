use habilis_network_iroh_webrtc_transport::iroh::endpoint::ReadExactError;

#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum ProtoError {
    #[error("the ticket {0}")]
    Ticket(&'static str),
    #[error("the ticket has version {found}, this build reads version {expected}")]
    TicketVersion { found: u8, expected: u8 },
    #[error("a head of {len} bytes is over the limit of {max} bytes")]
    HeadTooLong { len: usize, max: usize },
    #[error("the head is not valid: {0}")]
    HeadDecode(#[from] serde_json::Error),
    #[error("the head did not arrive: {0}")]
    HeadRead(#[from] ReadExactError),
}
