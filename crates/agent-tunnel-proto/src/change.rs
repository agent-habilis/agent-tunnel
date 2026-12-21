use serde::{Deserialize, Serialize};

/// Files that changed in a shared folder.
///
/// The provider of a folder opens 1 unidirectional stream on each
/// connection, and writes 1 framed `Change` to it for each batch of edits on
/// disk. A viewer reloads what the paths touch. A provider with nothing to
/// watch never writes, so the stream never shows up at the viewer.
#[expect(
    clippy::exhaustive_structs,
    reason = "a wire type: its fields are the protocol, and the native provider and the wasm client both build it"
)]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Change {
    /// Paths below the site root, starting with `/`, not percent-encoded.
    pub paths: Vec<String>,
}
