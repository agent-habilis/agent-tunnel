//! The head of a request.

use serde::{Deserialize, Serialize};

use crate::Headers;

#[expect(
    clippy::exhaustive_structs,
    reason = "a wire type: its fields are the protocol, and the native provider and the wasm client both build it"
)]
/// The head of a request, which the viewer sends first on a stream, before
/// the body.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RequestHead {
    /// The HTTP method, as the browser sent it: `GET`, `POST`.
    pub method: String,
    /// The path and query below the site root, starting with `/`.
    pub path: String,
    /// The request headers that the viewer forwards.
    pub headers: Headers,
}
