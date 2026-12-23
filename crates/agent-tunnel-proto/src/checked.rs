//! The text form of a ticket: its bytes and a checksum, in base64url.

use data_encoding::BASE64URL_NOPAD;

use crate::ProtoError;

const CHECKSUM_LEN: usize = 4;

/// `payload ‖ crc32(payload)(u32 LE)`, in base64url with no padding.
///
/// The checksum is there for a typo or a cut-off paste, not for security.
pub(crate) fn encode_checked(mut payload: Vec<u8>) -> String {
    let checksum = crc32fast::hash(&payload);
    payload.extend_from_slice(&checksum.to_le_bytes());
    BASE64URL_NOPAD.encode(&payload)
}

/// The payload of [`encode_checked`], with its checksum verified.
pub(crate) fn decode_checked(encoded: &str) -> Result<Vec<u8>, ProtoError> {
    let mut payload = BASE64URL_NOPAD
        .decode(encoded.as_bytes())
        .map_err(|_| ProtoError::Ticket("is not valid base64url"))?;
    let Some(end) = payload.len().checked_sub(CHECKSUM_LEN) else {
        return Err(ProtoError::Ticket("is truncated"));
    };
    let checksum = payload.split_off(end);
    if checksum != crc32fast::hash(&payload).to_le_bytes() {
        return Err(ProtoError::Ticket("has a typo or is cut off"));
    }
    Ok(payload)
}
