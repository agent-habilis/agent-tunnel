//! The arguments of `share_port`.

use rmcp::schemars;
use serde::Deserialize;

/// A local server to share.
#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub(crate) struct SharePortArgs {
    /// `[host:]port`, as in `docker run -p`: `3000`, `localhost:3000`, `127.0.0.1:3000`. The
    /// host defaults to `localhost`, and is this machine unless the server runs with `--any-host`.
    pub(crate) target: String,
}
