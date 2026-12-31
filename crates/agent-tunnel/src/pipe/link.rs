use habilis_network_iroh_webrtc_transport::iroh::Endpoint;
use habilis_network_iroh_webrtc_transport::iroh::endpoint::{Connection, RecvStream, SendStream};

/// A pipe that both sides agreed on, ready for its bytes.
#[derive(Debug)]
pub struct Link {
    pub(super) endpoint: Endpoint,
    pub(super) connection: Connection,
    pub(super) send: SendStream,
    pub(super) recv: RecvStream,
}
