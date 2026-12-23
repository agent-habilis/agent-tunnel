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
mod checked;
mod head;
mod headers;
mod pipe_hello;
mod pipe_mode;
mod pipe_reply;
mod pipe_ticket;
#[cfg(kani)]
mod proofs;
mod proto_error;
mod relays;
mod request_head;
mod response_head;
mod ticket;

/// The version of agent-tunnel. The browser client is a workspace of its own,
/// whose package version does not follow the releases, so it takes this one.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

pub use change::Change;
pub use head::{HEAD_PREFIX_LEN, MAX_HEAD_LEN, decode_head, encode_head, head_len, read_head};
pub use headers::Headers;
pub use pipe_hello::PipeHello;
pub use pipe_mode::PipeMode;
pub use pipe_reply::PipeReply;
pub use pipe_ticket::{PIPE_TOKEN_LEN, PipeTicket};
pub use proto_error::ProtoError;
pub use relays::relay_ladder;
pub use request_head::RequestHead;
pub use response_head::ResponseHead;
pub use ticket::Ticket;

/// The JSEP exchange that sets up a WebRTC session, carried over the relay.
pub const SIGNAL_ALPN: &[u8] = b"agent-tunnel/signal/1";

/// The HTTP exchanges, one per bidirectional stream.
pub const HTTP_ALPN: &[u8] = b"agent-tunnel/http/1";

/// 1 pipe between 2 native peers: see [`PipeHello`].
pub const PIPE_ALPN: &[u8] = b"agent-tunnel/pipe/1";

/// A request header from a viewer: its browser and system, `Safari · iPad`.
///
/// It is for the sharer's dashboard. A service worker cannot read
/// `user-agent`, so the viewer's page sends this one. The provider of a local
/// server drops it: it is the tunnel's, not the page's.
pub const VIEWER_HEADER: &str = "agent-tunnel-viewer";
