//! What a provider shares: a folder, or a local HTTP server.

use std::fmt;

use crate::site::Site;
use crate::upstream::Upstream;

/// What a provider shares: the place its requests are answered from.
#[derive(Debug, Clone)]
#[non_exhaustive]
pub enum Origin {
    /// A folder of static files, answered by the provider's own HTTP rules.
    Folder(Site),
    /// A local HTTP server: each request goes to it as it is.
    Port(Box<Upstream>),
}

impl fmt::Display for Origin {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Folder(site) => write!(formatter, "{}", site.root().display()),
            Self::Port(upstream) => write!(formatter, "http://{}", upstream.target()),
        }
    }
}
