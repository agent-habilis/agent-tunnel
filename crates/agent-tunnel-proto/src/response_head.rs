//! The head of a response.

use serde::{Deserialize, Serialize};

use crate::Headers;

#[expect(
    clippy::exhaustive_structs,
    reason = "a wire type: its fields are the protocol, and the native provider and the wasm client both build it"
)]
/// The head of a response, which the provider sends first on the stream,
/// before the body.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResponseHead {
    /// The HTTP status code.
    pub status: u16,
    /// The response headers.
    pub headers: Headers,
}
