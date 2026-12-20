//! The headers of a head.

/// Header pairs in wire order. A list, not a map: HTTP allows a name more
/// than once.
pub type Headers = Vec<(String, String)>;
