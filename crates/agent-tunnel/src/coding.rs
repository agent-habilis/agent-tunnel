//! The content codings that a response can be compressed with.

/// A content coding that a response can be compressed with.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum Coding {
    /// Brotli, `br`.
    Br,
    /// gzip.
    Gzip,
}

impl Coding {
    /// The name of the coding in `accept-encoding` and `content-encoding`.
    #[must_use]
    pub fn name(self) -> &'static str {
        match self {
            Self::Br => "br",
            Self::Gzip => "gzip",
        }
    }
}
