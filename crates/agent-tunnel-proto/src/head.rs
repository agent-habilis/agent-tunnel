use habilis_network_iroh_webrtc_transport::iroh::endpoint::RecvStream;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::ProtoError;

/// Header pairs in wire order. A list, not a map: HTTP allows a name more
/// than once.
pub type Headers = Vec<(String, String)>;

/// The length prefix of a head: a `u32`, little-endian.
pub const HEAD_PREFIX_LEN: usize = 4;

/// The largest head a peer accepts. A head carries only a method, a path and
/// headers, so 64 KiB is far above any real one, and a peer that sends a larger
/// prefix is refused before it allocates.
pub const MAX_HEAD_LEN: usize = 64 * 1024;

#[expect(
    clippy::exhaustive_structs,
    reason = "a wire type: its fields are the protocol, and the native provider and the wasm client both build it"
)]
/// The head of a request, which the viewer sends first on a stream, before
/// the body.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RequestHead {
    /// The HTTP method, as the browser sent it: `GET`, `POST`.
    pub method: String,
    /// The path and query below the site root, starting with `/`.
    pub path: String,
    /// The request headers that the viewer forwards.
    pub headers: Headers,
}

#[expect(
    clippy::exhaustive_structs,
    reason = "a wire type: its fields are the protocol, and the native provider and the wasm client both build it"
)]
/// The head of a response, which the provider sends first on the stream,
/// before the body.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResponseHead {
    /// The HTTP status code.
    pub status: u16,
    /// The response headers.
    pub headers: Headers,
}

/// `len(u32 LE) ‖ JSON`.
///
/// # Errors
/// The encoded head is longer than [`MAX_HEAD_LEN`].
pub fn encode_head<T: Serialize>(head: &T) -> Result<Vec<u8>, ProtoError> {
    let json = serde_json::to_vec(head)?;
    let len = json.len();
    let prefix: u32 = u32::try_from(len)
        .ok()
        .filter(|_| len <= MAX_HEAD_LEN)
        .ok_or(ProtoError::HeadTooLong {
            len,
            max: MAX_HEAD_LEN,
        })?;
    let mut framed = Vec::with_capacity(HEAD_PREFIX_LEN + len);
    framed.extend_from_slice(&prefix.to_le_bytes());
    framed.extend_from_slice(&json);
    Ok(framed)
}

/// The JSON length that a prefix announces.
///
/// # Errors
/// The length is over [`MAX_HEAD_LEN`].
pub fn head_len(prefix: [u8; HEAD_PREFIX_LEN]) -> Result<usize, ProtoError> {
    let len = u32::from_le_bytes(prefix) as usize;
    if len > MAX_HEAD_LEN {
        return Err(ProtoError::HeadTooLong {
            len,
            max: MAX_HEAD_LEN,
        });
    }
    Ok(len)
}

/// Read 1 framed head from a stream: the length prefix, then the JSON.
///
/// # Errors
/// The stream ends first, the length is over [`MAX_HEAD_LEN`], or the JSON is
/// not a head of type `T`.
pub async fn read_head<T: DeserializeOwned>(recv: &mut RecvStream) -> Result<T, ProtoError> {
    let mut prefix = [0; HEAD_PREFIX_LEN];
    recv.read_exact(&mut prefix).await?;
    let mut json = vec![0; head_len(prefix)?];
    recv.read_exact(&mut json).await?;
    decode_head(&json)
}

/// Decode the JSON part of a head, without its prefix.
///
/// # Errors
/// The bytes are not a JSON head of type `T`.
pub fn decode_head<T: DeserializeOwned>(json: &[u8]) -> Result<T, ProtoError> {
    Ok(serde_json::from_slice(json)?)
}

#[cfg(test)]
mod tests {
    use anyhow::Result;

    use super::{
        HEAD_PREFIX_LEN, MAX_HEAD_LEN, ProtoError, RequestHead, ResponseHead, decode_head,
        encode_head, head_len,
    };

    fn split(framed: &[u8]) -> Result<([u8; HEAD_PREFIX_LEN], &[u8])> {
        let (prefix, json) = framed.split_at(HEAD_PREFIX_LEN);
        Ok((prefix.try_into()?, json))
    }

    #[test]
    fn request_head_round_trips() -> Result<()> {
        let head = RequestHead {
            method: String::from("GET"),
            path: String::from("/css/site.css?v=2"),
            headers: vec![
                ("accept".into(), "text/css".into()),
                ("accept".into(), "*/*".into()),
            ],
        };
        let framed = encode_head(&head)?;
        let (prefix, json) = split(&framed)?;
        assert_eq!(
            head_len(prefix)?,
            json.len(),
            "the prefix announces the length of the JSON"
        );
        assert_eq!(
            decode_head::<RequestHead>(json)?,
            head,
            "the provider reads back the same method, path and headers"
        );
        Ok(())
    }

    #[test]
    fn response_head_round_trips() -> Result<()> {
        let head = ResponseHead {
            status: 404,
            headers: vec![("content-type".into(), "text/plain".into())],
        };
        let framed = encode_head(&head)?;
        let (_, json) = split(&framed)?;
        assert_eq!(
            decode_head::<ResponseHead>(json)?,
            head,
            "the provider reads back the same status and headers"
        );
        Ok(())
    }

    #[test]
    fn a_prefix_over_the_limit_is_refused() -> Result<()> {
        let prefix = u32::try_from(MAX_HEAD_LEN + 1)?.to_le_bytes();
        let refused = head_len(prefix);
        assert!(
            matches!(&refused, Err(ProtoError::HeadTooLong { len, .. }) if *len == MAX_HEAD_LEN + 1),
            "a prefix of 1 byte over the limit is refused, got {refused:?}"
        );
        Ok(())
    }

    #[test]
    fn a_head_over_the_limit_is_not_encoded() {
        let head = RequestHead {
            method: "GET".into(),
            path: "/".repeat(MAX_HEAD_LEN),
            headers: vec![],
        };
        let refused = encode_head(&head);
        assert!(
            matches!(refused, Err(ProtoError::HeadTooLong { .. })),
            "a head larger than 64 KiB never goes on the wire, got {refused:?}"
        );
    }

    #[test]
    fn malformed_json_is_refused() {
        let refused = decode_head::<RequestHead>(b"{\"method\":");
        assert!(
            matches!(refused, Err(ProtoError::HeadDecode(_))),
            "a cut-off JSON head is refused, got {refused:?}"
        );
    }
}
