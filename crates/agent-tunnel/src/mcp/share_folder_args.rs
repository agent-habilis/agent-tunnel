//! The arguments of `share_folder`.

use rmcp::schemars;
use serde::Deserialize;

/// What `share_folder` takes: the folder or file, and whether its pages reload on change.
#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub(crate) struct ShareFolderArgs {
    /// The folder or file to share: an absolute path, or one that starts with `~`.
    pub(crate) path: String,
    /// Reload the open pages when a shared file changes. Default: true.
    #[serde(default)]
    pub(crate) watch: Option<bool>,
}
