//! The browser client of agent-tunnel: an iroh endpoint in a tab that sends
//! HTTP exchanges to the provider.
//!
//! # 2 endpoints, 1 key
//!
//! - The *signal* endpoint holds the relay. It swaps 1 JSEP envelope in each
//!   direction with the provider.
//! - The *data* endpoint has no relay and only the WebRTC transport. It
//!   carries the HTTP traffic.
//!
//! iroh does not move a live connection onto a transport attached after it.
//! A dial from the signal endpoint would settle on the relay and stay there,
//! so the data endpoint has no other path to settle on. 1 key, because the
//! provider keys its WebRTC sessions by endpoint id. Only the signal endpoint
//! holds the relay: 2 endpoints with 1 key on 1 relay fight over the
//! registration. (From the `chat-webrtc` example of the transport crate.)
//!
//! If the JSEP round fails, the HTTP connection goes over the relay instead,
//! and [`Tunnel::transport`] says `relay`.
//!
//! A page loads the module that `wasm-bindgen` makes, then dials a provider
//! by the hash of its link, and reads 1 response:
//!
//! ```js
//! import init, { Tunnel } from './agent_tunnel_wasm.js'
//!
//! await init()
//! const tunnel = await Tunnel.connect(hash, 33_000) // ms
//! const response = await tunnel.fetch('GET', '/index.html', '[]', undefined)
//! const status = response.status
//! for (let chunk = await response.read(); chunk; chunk = await response.read()) {
//!   // each chunk is a Uint8Array of the body, decoded
//! }
//! tunnel.close()
//! ```

mod negotiate;
mod provider;
mod relay_identity;
mod tunnel;
mod tunnel_events;
mod tunnel_response;

pub use provider::Provider;
pub use tunnel::Tunnel;
pub(crate) use tunnel::{err, online_builder, rtt_ms_of, transport_of};
pub use tunnel_events::TunnelEvents;
pub use tunnel_response::TunnelResponse;
