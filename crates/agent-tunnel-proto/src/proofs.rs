//! Kani proofs of the wire vocabulary. `cargo task kani` runs them.

use crate::{HEAD_PREFIX_LEN, MAX_HEAD_LEN, ProtoError, head_len};

/// Any 4 bytes off the wire give the length they announce, at most
/// [`MAX_HEAD_LEN`], or a refusal of the length over it: a peer never
/// allocates for a head over the limit.
#[kani::proof]
fn a_prefix_gives_its_length_or_a_refusal() {
    let prefix: [u8; HEAD_PREFIX_LEN] = [kani::any(), kani::any(), kani::any(), kani::any()];
    let announced = u32::from_le_bytes(prefix) as usize;
    match head_len(prefix) {
        Ok(len) => {
            kani::cover!(len == MAX_HEAD_LEN, "the largest head passes");
            assert!(
                len == announced && len <= MAX_HEAD_LEN,
                "a length within the limit"
            );
        }
        Err(ProtoError::HeadTooLong { len, max }) => {
            kani::cover!(len == MAX_HEAD_LEN + 1, "one byte over is refused");
            assert!(
                len == announced && len > max && max == MAX_HEAD_LEN,
                "a refusal of a length over the limit"
            );
        }
        Err(_) => panic!("head_len fails only on a length over the limit"),
    }
}
