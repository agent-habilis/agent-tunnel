//! Which transport carries a connection: `webrtc`, `ip`, `relay` or `none`.

use std::time::Duration;

use habilis_network_iroh_webrtc_transport::WEBRTC_TRANSPORT_ID;
use habilis_network_iroh_webrtc_transport::iroh::TransportAddr;
use habilis_network_iroh_webrtc_transport::iroh::endpoint::{Connection, Path};
use tokio::time::{self, Instant};

/// The handshake ends on the first path that answers, and the selector can
/// move it soon after. 3 s is past that move.
const SETTLE_TIMEOUT: Duration = Duration::from_secs(3);
const SETTLE_POLL: Duration = Duration::from_millis(100);

/// The selected path after it settles, or after 3 s.
pub async fn settled_label(connection: &Connection) -> String {
    let deadline = Instant::now() + SETTLE_TIMEOUT;
    loop {
        let label = selected_label(connection);
        if label == "webrtc" || Instant::now() >= deadline {
            return label;
        }
        time::sleep(SETTLE_POLL).await;
    }
}

/// The kind of the connection's selected path now: `webrtc`, `relay`, `ip`,
/// or `none` while no path is selected.
#[must_use]
pub fn selected_label(connection: &Connection) -> String {
    let paths = connection.paths();
    let Some(selected) = paths.iter().find(Path::is_selected) else {
        return "none".to_owned();
    };
    match selected.remote_addr() {
        TransportAddr::Custom(custom) if custom.id() == WEBRTC_TRANSPORT_ID => {
            String::from("webrtc")
        }
        TransportAddr::Custom(custom) => format!("custom({})", custom.id()),
        TransportAddr::Ip(_) => String::from("ip"),
        TransportAddr::Relay(_) => String::from("relay"),
        other => format!("{other:?}"),
    }
}
