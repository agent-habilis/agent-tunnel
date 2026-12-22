//! The arguments of `share_folder`.

use rmcp::schemars;
use serde::Deserialize;

/// What `share_folder` takes: the folder, and whether its pages reload on change.
#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub(crate) struct ShareFolderArgs {
    /// The folder to share: absolute, or relative to the server's working directory.
    pub(crate) path: String,
    /// Reload the open pages when a file in the folder changes. Default: true.
    #[serde(default)]
    pub(crate) watch: Option<bool>,
}
