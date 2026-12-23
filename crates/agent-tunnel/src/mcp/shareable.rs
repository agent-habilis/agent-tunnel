//! What `share_folder` shares.

use std::path::PathBuf;

/// A folder, or 1 file of a folder, alone: canonical, and checked by the
/// folder guard.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Shareable {
    Folder(PathBuf),
    File(PathBuf),
}
