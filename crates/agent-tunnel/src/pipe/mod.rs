//! 1 pipe of raw bytes between 2 native peers.
//!
//! A [`PipeHost`] makes a ticket and waits; [`guest::join`] takes the pipe with it.
//! Each gets a [`Link`], and [`pump::run`] moves the bytes between the link and a
//! [`Local`]: stdin and stdout, or those of a command. See
//! [`PipeHello`](agent_tunnel_proto::PipeHello) for the protocol.

mod codes;
mod endpoint;
pub mod guest;
mod link;
mod local;
mod pipe_error;
mod pipe_host;
pub mod pump;

pub use link::Link;
pub use local::Local;
pub use pipe_error::PipeError;
pub use pipe_host::PipeHost;
