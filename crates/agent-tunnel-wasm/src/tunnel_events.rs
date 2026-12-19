use agent_tunnel_proto::{Change, read_head};
use habilis_network_iroh_webrtc_transport::iroh::endpoint::RecvStream;
use wasm_bindgen::JsValue;
use wasm_bindgen::prelude::wasm_bindgen;

/// The changes that a folder provider pushes: see [`Change`].
#[wasm_bindgen]
#[derive(Debug)]
pub struct TunnelEvents {
    recv: Option<RecvStream>,
}

impl TunnelEvents {
    pub(crate) fn new(recv: RecvStream) -> Self {
        Self { recv: Some(recv) }
    }
}

#[wasm_bindgen]
impl TunnelEvents {
    /// The next change as JSON, `{"paths": ["/css/site.css"]}`, or `None`
    /// once the stream ends.
    ///
    /// # Errors
    /// The provider sends a bad frame.
    pub async fn next(&mut self) -> Result<Option<String>, JsValue> {
        let Some(recv) = self.recv.as_mut() else {
            return Ok(None);
        };
        match read_head::<Change>(recv).await {
            Ok(change) => serde_json::to_string(&change)
                .map(Some)
                .map_err(|error| crate::err("encode the change", &error)),
            Err(agent_tunnel_proto::ProtoError::HeadDecode(error)) => {
                Err(crate::err("read a change", &error))
            }
            // The stream or the connection ended.
            Err(_) => {
                self.recv = None;
                Ok(None)
            }
        }
    }
}
