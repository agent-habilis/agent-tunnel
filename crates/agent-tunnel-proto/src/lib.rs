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
//! The end of a stream delimits the body, so a body needs no length. A head
//! is framed as its JSON length, then its JSON:
//!
//! ```
//! use agent_tunnel_proto::{HEAD_PREFIX_LEN, RequestHead, decode_head, encode_head, head_len};
//!
//! let head = RequestHead {
//!     method: "GET".into(),
//!     path: "/index.html".into(),
//!     headers: vec![],
//! };
//! let framed = encode_head(&head)?;
//! let (prefix, json) = framed.split_at(HEAD_PREFIX_LEN);
//! assert_eq!(head_len(prefix.try_into()?)?, json.len());
//! let read: RequestHead = decode_head(json)?;
//! assert_eq!(read, head);
//! # Ok::<(), Box<dyn std::error::Error>>(())
//! ```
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

/// A request header from a viewer: its browser and system, `Safari · iPad`.
///
/// It is for the sharer's dashboard. A service worker cannot read
/// `user-agent`, so the viewer's page sends this one. The provider of a local
/// server drops it: it is the tunnel's, not the page's.
pub const VIEWER_HEADER: &str = "agent-tunnel-viewer";
