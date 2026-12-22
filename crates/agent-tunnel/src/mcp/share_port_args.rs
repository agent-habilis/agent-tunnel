//! The arguments of `share_port`.

use rmcp::schemars;
use serde::Deserialize;

/// A local server to share.
#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub(crate) struct SharePortArgs {
    /// `[host:]port`, as in `docker run -p`: `3000`, `127.0.0.1:3000`, `box.lan:8080`. The host
    /// defaults to `localhost`.
    pub(crate) target: String,
}
