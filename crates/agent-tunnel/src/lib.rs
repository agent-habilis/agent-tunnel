//! agent-tunnel: share a folder of static files, or a local HTTP server,
//! with browsers, peer to peer.
//!
//! A folder is served by the rules of a static web server; the type of each
//! file comes from its extension alone:
//!
//! ```
//! use std::path::Path;
//!
//! use agent_tunnel::mime;
//!
//! let html = mime::content_type(Path::new("site/index.html"));
//! assert_eq!(html, "text/html; charset=utf-8");
//! ```

pub mod client_identity;
pub mod coding;
pub mod encoding;
pub mod http_acceptor;
pub mod list_entry;
pub mod listing;
pub mod mime;
pub mod monitor;
pub mod origin;
pub mod path;
#[cfg(kani)]
mod proofs;
pub mod provider;
pub mod signal_acceptor;
pub mod site;
pub mod target;
pub mod upstream;
pub mod watcher;
