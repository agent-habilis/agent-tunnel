use serde::{Deserialize, Serialize};

/// The directions of a pipe.
#[expect(
    clippy::exhaustive_enums,
    reason = "a wire type: a third mode is another version of the protocol"
)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PipeMode {
    /// From the host to the guest: `pipe send` and `pipe recv`.
    OneWay,
    /// Both directions: `pipe open` and `pipe join`.
    TwoWay,
}
