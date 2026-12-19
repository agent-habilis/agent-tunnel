//! The wire vocabulary of agent-tunnel: the ALPNs, the ticket, and the
//! request and response heads.
//!
//! One HTTP exchange is one bidirectional QUIC stream:
//!
//! - the client writes a framed [`RequestHead`], then the request body, then
//!   finishes its half;
//! - the provider writes a framed [`ResponseHead`], then the response body,
//!   then finishes its half.
//!
//! The end of a stream delimits the body, so a body needs no length.
//!
//! A folder provider also opens 1 unidirectional stream per connection, and
//! pushes a framed [`Change`] on it when files change on disk.

mod change;
mod head;
mod proto_error;
mod relays;
mod ticket;

pub use change::Change;
pub use head::{
    HEAD_PREFIX_LEN, Headers, MAX_HEAD_LEN, RequestHead, ResponseHead, decode_head, encode_head,
    head_len, read_head,
};
pub use proto_error::ProtoError;
pub use relays::relay_ladder;
pub use ticket::Ticket;

/// The JSEP exchange that sets up a WebRTC session, carried over the relay.
pub const SIGNAL_ALPN: &[u8] = b"agent-tunnel/signal/1";

/// The HTTP exchanges, one per bidirectional stream.
pub const HTTP_ALPN: &[u8] = b"agent-tunnel/http/1";

/// The QUIC error code that resets a response stream when its body stops early.
/// The stream must not just drop: the drop finishes it, and the body then looks
/// complete.
pub const CUT_BODY: u32 = 1;

/// A request header from a viewer: its browser and system, `Safari · iPad`,
/// for the sharer's dashboard. A service worker cannot read `user-agent`, so
/// the viewer's page sends this one. The provider of a local server drops
/// it: it is the tunnel's, not the page's.
pub const VIEWER_HEADER: &str = "agent-tunnel-viewer";
