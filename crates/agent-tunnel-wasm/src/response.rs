use std::cell::RefCell;

use agent_tunnel_proto::ResponseHead;
use habilis_network_iroh_webrtc_transport::iroh::endpoint::RecvStream;
use wasm_bindgen::prelude::{JsValue, wasm_bindgen};

use crate::err;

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
}

impl TunnelResponse {
    pub(crate) fn new(head: ResponseHead, recv: RecvStream) -> Self {
        Self {
            head,
            recv: RefCell::new(Some(recv)),
        }
    }
}

#[wasm_bindgen]
impl TunnelResponse {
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

    /// The next piece of the body, or `undefined` at its end.
    ///
    /// # Errors
    /// The stream fails, or a read is already in flight.
    pub async fn read(&self) -> Result<Option<js_sys::Uint8Array>, JsValue> {
        let Some(mut recv) = self.recv.borrow_mut().take() else {
            return Ok(None);
        };
        let chunk = recv
            .read_chunk(CHUNK)
            .await
            .map_err(|error| err("read the body", &error))?;
        match chunk {
            Some(bytes) => {
                *self.recv.borrow_mut() = Some(recv);
                Ok(Some(js_sys::Uint8Array::from(bytes.as_ref())))
            }
            None => Ok(None),
        }
    }

    /// Stop the body: the provider stops its send. Idempotent.
    pub fn cancel(&self) {
        if let Some(mut recv) = self.recv.borrow_mut().take() {
            recv.stop(0u32.into()).ok();
        }
    }
}
