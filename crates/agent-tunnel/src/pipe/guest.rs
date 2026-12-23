//! The side of a pipe that has the ticket.

use std::time::Duration;

use agent_tunnel_proto::{
    PIPE_ALPN, PIPE_TOKEN_LEN, PipeHello, PipeMode, PipeReply, encode_head, read_head,
};
use habilis_network_iroh_webrtc_transport::iroh::{Endpoint, EndpointAddr};
use tokio::time;

use super::{Link, PipeError, endpoint as pipe_endpoint};
use crate::provider::Reach;

const JOIN_TIMEOUT: Duration = Duration::from_secs(30);

/// Take the pipe of `host` with the token of its ticket.
///
/// # Errors
/// The host does not answer, or refuses.
pub async fn join(
    reach: Reach,
    host: EndpointAddr,
    token: [u8; PIPE_TOKEN_LEN],
    mode: PipeMode,
) -> Result<Link, PipeError> {
    let endpoint = pipe_endpoint::bind(reach, vec![]).await?;
    let hello = PipeHello { token, mode };
    let greeting = greet(&endpoint, host, &hello);
    let result = time::timeout(JOIN_TIMEOUT, greeting)
        .await
        .unwrap_or(Err(PipeError::NoAnswer));
    if result.is_err() {
        pipe_endpoint::close(&endpoint).await;
    }
    result
}

async fn greet(
    endpoint: &Endpoint,
    host: EndpointAddr,
    hello: &PipeHello,
) -> Result<Link, PipeError> {
    let connection = endpoint.connect(host, PIPE_ALPN).await?;
    let (mut send, mut recv) = connection.open_bi().await?;
    send.write_all(&encode_head(hello)?).await?;
    match read_head(&mut recv).await? {
        PipeReply::Accepted => Ok(Link {
            endpoint: endpoint.clone(),
            connection,
            send,
            recv,
        }),
        PipeReply::WrongToken => Err(PipeError::WrongToken),
        PipeReply::Taken => Err(PipeError::Taken),
        PipeReply::WrongMode => Err(PipeError::WrongMode),
    }
}
