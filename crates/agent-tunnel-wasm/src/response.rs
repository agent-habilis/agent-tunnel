use std::cell::{Cell, RefCell};

use agent_tunnel_proto::ResponseHead;
use habilis_network_iroh_webrtc_transport::iroh::endpoint::RecvStream;
use wasm_bindgen::JsValue;
use wasm_bindgen::prelude::wasm_bindgen;

/// The largest piece that 1 [`TunnelResponse::read`] returns.
const CHUNK: usize = 64 * 1024;

/// The head of 1 response, and its body as a pull source.
#[wasm_bindgen]
#[derive(Debug)]
pub struct TunnelResponse {
    head: ResponseHead,
    /// `None` while a read is in flight, and after the body ends. A `RefCell`
    /// borrow held across an `await` would panic on a second read.
    recv: RefCell<Option<RecvStream>>,
    decoder: RefCell<Option<Decoder>>,
    wire_bytes: Cell<f64>,
}

impl TunnelResponse {
    /// A body in a coding that the tunnel asked for is decoded here, and its
    /// head loses the headers that describe the coded bytes.
    pub(crate) fn new(mut head: ResponseHead, recv: RecvStream) -> Self {
        let decoder = header(&head, "content-encoding").and_then(Decoder::for_coding);
        if decoder.is_some() {
            head.headers.retain(|(name, _)| {
                !name.eq_ignore_ascii_case("content-encoding")
                    && !name.eq_ignore_ascii_case("content-length")
            });
        }
        Self {
            head,
            recv: RefCell::new(Some(recv)),
            decoder: RefCell::new(decoder),
            wire_bytes: Cell::new(0.0),
        }
    }
}

fn header<'a>(head: &'a ResponseHead, name: &str) -> Option<&'a str> {
    let (_, value) = head
        .headers
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))?;
    Some(value.as_str())
}

/// A streaming decoder: coded bytes in, decoded bytes out.
enum Decoder {
    Gzip(flate2::write::GzDecoder<Vec<u8>>),
    Br(Box<brotli_decompressor::DecompressorWriter<Vec<u8>>>),
}

impl std::fmt::Debug for Decoder {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(match self {
            Self::Gzip(_) => "Decoder::Gzip",
            Self::Br(_) => "Decoder::Br",
        })
    }
}

impl Decoder {
    fn for_coding(coding: &str) -> Option<Self> {
        match coding.trim().to_ascii_lowercase().as_str() {
            "gzip" | "x-gzip" => Some(Self::Gzip(flate2::write::GzDecoder::new(Vec::new()))),
            "br" => Some(Self::Br(Box::new(
                brotli_decompressor::DecompressorWriter::new(Vec::new(), 4096),
            ))),
            _ => None,
        }
    }

    /// Decode `coded`, and take what is decoded so far.
    fn push(&mut self, coded: &[u8]) -> std::io::Result<Vec<u8>> {
        use std::io::Write as _;

        Ok(match self {
            Self::Gzip(decoder) => {
                decoder.write_all(coded)?;
                std::mem::take(decoder.get_mut())
            }
            Self::Br(decoder) => {
                decoder.write_all(coded)?;
                std::mem::take(decoder.get_mut())
            }
        })
    }

    /// The rest of the body. Fails on a truncated stream.
    fn finish(&mut self) -> std::io::Result<Vec<u8>> {
        Ok(match self {
            Self::Gzip(decoder) => {
                decoder.try_finish()?;
                std::mem::take(decoder.get_mut())
            }
            Self::Br(decoder) => {
                decoder.close()?;
                std::mem::take(decoder.get_mut())
            }
        })
    }
}

#[wasm_bindgen]
impl TunnelResponse {
    /// The HTTP status code.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn status(&self) -> u16 {
        self.head.status
    }

    /// The headers as a JSON list of `[name, value]` pairs.
    #[wasm_bindgen(getter, js_name = "headersJson")]
    #[must_use]
    pub fn headers_json(&self) -> String {
        serde_json::to_string(&self.head.headers).unwrap_or_else(|_| "[]".to_owned())
    }

    /// The body bytes read from the wire so far, before any decoding.
    #[wasm_bindgen(getter, js_name = "wireBytes")]
    #[must_use]
    pub fn wire_bytes(&self) -> f64 {
        self.wire_bytes.get()
    }

    /// The next piece of the body, decoded, or `undefined` at its end.
    ///
    /// # Errors
    /// The stream fails, the coded body is not valid, or a read is already in
    /// flight.
    pub async fn read(&self) -> Result<Option<js_sys::Uint8Array>, JsValue> {
        loop {
            let Some(mut recv) = self.recv.borrow_mut().take() else {
                return Ok(None);
            };
            let chunk = recv
                .read_chunk(CHUNK)
                .await
                .map_err(|error| crate::err("read the body", &error))?;
            let mut slot = self.decoder.borrow_mut();
            let Some(chunk) = chunk else {
                let rest = match slot.as_mut() {
                    Some(decoder) => decoder
                        .finish()
                        .map_err(|error| crate::err("decode the body", &error))?,
                    None => Vec::new(),
                };
                return Ok((!rest.is_empty()).then(|| js_sys::Uint8Array::from(rest.as_slice())));
            };
            *self.recv.borrow_mut() = Some(recv);
            #[expect(clippy::cast_precision_loss, reason = "a body is far below 2^53 bytes")]
            self.wire_bytes
                .set(self.wire_bytes.get() + chunk.len() as f64);
            let Some(decoder) = slot.as_mut() else {
                return Ok(Some(js_sys::Uint8Array::from(chunk.as_ref())));
            };
            let plain = decoder
                .push(&chunk)
                .map_err(|error| crate::err("decode the body", &error))?;
            // A coded piece can decode to nothing yet: read on.
            if !plain.is_empty() {
                return Ok(Some(js_sys::Uint8Array::from(plain.as_slice())));
            }
        }
    }

    /// Stop the body: the provider stops its send. Idempotent.
    pub fn cancel(&self) {
        if let Some(mut recv) = self.recv.borrow_mut().take() {
            recv.stop(0u32.into()).ok();
        }
    }
}
