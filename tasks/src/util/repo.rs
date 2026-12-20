//! Where things are in the repository.

use std::path::{Path, PathBuf};

/// The browser client: a workspace of its own (see the root `Cargo.toml`), so
/// a root `cargo` command never reaches it.
pub(crate) const WASM_CRATE: &str = "crates/agent-tunnel-wasm";

/// Workspace root: the parent of this crate's `tasks/` manifest dir.
/// Falls back to CWD if the env var is somehow missing.
pub(crate) fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map_or_else(
            || std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")),
            Path::to_path_buf,
        )
}
