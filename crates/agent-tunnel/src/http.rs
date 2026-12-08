//! [`HTTP_ALPN`](agent_tunnel_proto::HTTP_ALPN): 1 connection per browser,
//! 1 bidirectional stream per request.

use std::io::SeekFrom;

use agent_tunnel_proto::{RequestHead, encode_head, read_head};
use anyhow::{Context as _, Result};
use habilis_network_iroh_webrtc_transport::WebRtcHandle;
use habilis_network_iroh_webrtc_transport::iroh::endpoint::{Connection, RecvStream, SendStream};
use habilis_network_iroh_webrtc_transport::iroh::protocol::{AcceptError, ProtocolHandler};
use tokio::io::{AsyncReadExt as _, AsyncSeekExt as _};

use crate::path;
use crate::site::{Answer, Site};

#[derive(Debug, Clone)]
pub struct HttpAcceptor {
    site: Site,
    /// Only to release a peer's WebRTC session when its connection ends.
    handle: WebRtcHandle,
}

impl HttpAcceptor {
    #[must_use]
    pub fn new(site: Site, handle: WebRtcHandle) -> Self {
        Self { site, handle }
    }
}

impl ProtocolHandler for HttpAcceptor {
    async fn accept(&self, connection: Connection) -> Result<(), AcceptError> {
        let remote = connection.remote_id();
        println!(
            "+ {} connected over {}",
            remote.fmt_short(),
            path::settled_label(&connection).await
        );
        loop {
            let Ok((send, recv)) = connection.accept_bi().await else {
                break;
            };
            let site = self.site.clone();
            tokio::spawn(async move {
                if let Err(error) = exchange(&site, send, recv).await {
                    tracing::debug!(%error, "an exchange failed");
                }
            });
        }
        println!("- {} disconnected", remote.fmt_short());
        // Without this the session stays in the registry until its driver sees
        // the channel die.
        if self.handle.detach(&remote) {
            tracing::debug!(%remote, "released the WebRTC session");
        }
        Ok(())
    }
}

async fn exchange(site: &Site, mut send: SendStream, mut recv: RecvStream) -> Result<()> {
    let request: RequestHead = read_head(&mut recv).await.context("read the request")?;
    tracing::info!(method = %request.method, path = %request.path, "request");
    match site.answer(&request).await {
        Answer::Fixed { head, body } => {
            send.write_all(&encode_head(&head)?).await?;
            send.write_all(&body).await?;
        }
        Answer::File {
            head,
            path,
            bytes,
            body,
        } => {
            send.write_all(&encode_head(&head)?).await?;
            if body {
                let mut file = tokio::fs::File::open(&path)
                    .await
                    .with_context(|| format!("open {}", path.display()))?;
                file.seek(SeekFrom::Start(bytes.start)).await?;
                tokio::io::copy(&mut file.take(bytes.end - bytes.start), &mut send).await?;
            }
        }
    }
    send.finish()?;
    // Wait for the peer to read the last bytes. Without it, a connection that
    // closes at once can lose the tail of the stream.
    send.stopped().await.ok();
    Ok(())
}
