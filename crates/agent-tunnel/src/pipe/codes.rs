//! The codes that close the connection of a pipe.
//!
//! 0 to 255 is a verdict: the side is done, and its command had that status.

use habilis_network_iroh_webrtc_transport::iroh::endpoint::VarInt;

/// The side was told to stop, or the reader of its output went away.
pub(super) const STOPPED: VarInt = VarInt::from_u32(0x100);

/// The side could not go on: its input or its output failed.
pub(super) const FAILED: VarInt = VarInt::from_u32(0x101);

/// The host did not accept the guest.
pub(super) const REFUSED: VarInt = VarInt::from_u32(0x102);

/// Stops a stream whose bytes nobody reads any more. It is not a failure.
pub(super) const NOT_WANTED: VarInt = VarInt::from_u32(0);

/// The verdict in a close code, if it is one.
pub(super) fn verdict(code: VarInt) -> Option<u8> {
    u8::try_from(code.into_inner()).ok()
}
