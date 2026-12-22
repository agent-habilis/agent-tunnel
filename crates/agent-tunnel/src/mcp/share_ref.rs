//! The argument of `share_status` and `stop_share`: which share.

use rmcp::schemars;
use serde::Deserialize;

/// 1 share, by the id that `share_folder`, `share_port` or `list_shares` gave.
#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub(crate) struct ShareRef {
    /// The share's id, such as `s1`.
    pub(crate) id: String,
}
