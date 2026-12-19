//! 1 row of a folder listing.

/// 1 row of a listing: a file or a folder.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct ListEntry {
    /// The file name, not a path.
    pub name: String,
    /// True for a folder.
    pub dir: bool,
    /// Bytes. 0 for a folder.
    pub size: u64,
    /// Milliseconds since the Unix epoch, or `None` if not known.
    pub modified: Option<i64>,
}
