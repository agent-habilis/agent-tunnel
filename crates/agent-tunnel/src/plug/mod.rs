//! `agent-tunnel plug` / `agent-tunnel unplug`: register `agent-tunnel mcp`
//! in the agent apps on this machine, or take it out, with agent-gossip's
//! output: a status line per client, then the roster of every client.
//! macOS only for now.

mod client;
mod mcp_entry;
mod roster;
mod status;

pub(crate) use self::client::Client;
pub(crate) use self::roster::{plug, unplug};
