//! [`HTTP_ALPN`](agent_tunnel_proto::HTTP_ALPN): 1 connection per browser,
//! 1 bidirectional stream per request.

use std::io::SeekFrom;
use std::sync::Arc;

use agent_tunnel_proto::Change;
use agent_tunnel_proto::{RequestHead, encode_head, read_head};
use anyhow::{Context as _, Result};
use async_compression::Level;
use async_compression::tokio::bufread::{BrotliEncoder, GzipEncoder};
use habilis_network_iroh_webrtc_transport::WebRtcHandle;
use habilis_network_iroh_webrtc_transport::iroh::endpoint::{Connection, RecvStream, SendStream};
use habilis_network_iroh_webrtc_transport::iroh::protocol::{AcceptError, ProtocolHandler};
use tokio::io::{AsyncBufRead, AsyncReadExt as _, AsyncSeekExt as _, BufReader};
use tokio::sync::broadcast;

use crate::coding::Coding;
use crate::encoding;
use crate::monitor::Monitor;
use crate::origin::Origin;
use crate::path;
use crate::site::{Answer, Site};
use crate::upstream::{ReplyBody, Upstream};

/// The handler of the HTTP protocol: each stream of a viewer's connection is
/// 1 request to the origin.
#[derive(Debug, Clone)]
pub struct HttpAcceptor {
    origin: Origin,
    /// Only to release a peer's WebRTC session when its connection ends.
    handle: WebRtcHandle,
    /// Changes on disk to push to each viewer, for a watched folder.
    changes: Option<broadcast::Sender<Change>>,
    /// The record of viewers and requests, for the output.
    monitor: Arc<Monitor>,
}

impl HttpAcceptor {
    /// A handler that answers from `origin`, pushes `changes` to each
    /// viewer, and records both in `monitor`.
    #[must_use]
    pub fn new(
        origin: Origin,
        handle: WebRtcHandle,
        changes: Option<broadcast::Sender<Change>>,
        monitor: Arc<Monitor>,
    ) -> Self {
        Self {
            origin,
            handle,
            changes,
            monitor,
        }
    }
}

impl ProtocolHandler for HttpAcceptor {
    async fn accept(&self, connection: Connection) -> Result<(), AcceptError> {
        let remote = connection.remote_id();
        // Before the log line, which waits for the path to settle: an edit in
        // that time still reaches the viewer.
        let pusher = self
            .changes
            .as_ref()
            .map(|changes| tokio::spawn(push_changes(connection.clone(), changes.subscribe())));
        let id = remote.fmt_short().to_string();
        self.monitor
            .connected(&id, &path::settled_label(&connection).await);
        loop {
            let Ok((send, recv)) = connection.accept_bi().await else {
                break;
            };
            let origin = self.origin.clone();
            tokio::spawn(answer(origin, Arc::clone(&self.monitor), send, recv));
        }
        if let Some(pusher) = pusher {
            pusher.abort();
        }
        self.monitor.disconnected(&id);
        // Without this the session stays in the registry until its driver sees
        // the channel die.
        if self.handle.detach(&remote) {
            tracing::debug!(%remote, "released the WebRTC session");
        }
        Ok(())
    }
}

/// What 1 exchange sent: the request, the status of its answer, and the
/// bytes on the wire.
struct Served {
    method: String,
    path: String,
    status: u16,
    bytes: u64,
}

/// 1 exchange, from the origin: a file of the folder, or the local server.
async fn answer(origin: Origin, monitor: Arc<Monitor>, send: SendStream, recv: RecvStream) {
    let result = match &origin {
        Origin::Folder(site) => exchange(site, send, recv).await,
        Origin::Port(upstream) => proxy_exchange(upstream, send, recv).await,
    };
    match result {
        Ok(served) => monitor.served(&served.method, &served.path, served.status, served.bytes),
        Err(error) => tracing::debug!(%error, "an exchange failed"),
    }
}

async fn exchange(site: &Site, mut send: SendStream, mut recv: RecvStream) -> Result<Served> {
    let request: RequestHead = read_head(&mut recv).await.context("read the request")?;
    tracing::info!(method = %request.method, path = %request.path, "request");
    let (status, bytes) = match site.answer(&request).await {
        Answer::Fixed { mut head, body } => {
            let coding = encoding::apply(&request, &mut head);
            let framed = encode_head(&head)?;
            send.write_all(&framed).await?;
            let body_bytes = send_body(body.as_slice(), coding, &mut send).await?;
            (head.status, wire(&framed) + body_bytes)
        }
        Answer::File {
            mut head,
            path,
            bytes,
            body,
        } => {
            let coding = encoding::apply(&request, &mut head);
            let framed = encode_head(&head)?;
            send.write_all(&framed).await?;
            let mut body_bytes = 0;
            if body {
                let mut file = tokio::fs::File::open(&path)
                    .await
                    .with_context(|| format!("open {}", path.display()))?;
                file.seek(SeekFrom::Start(bytes.start)).await?;
                let part = BufReader::new(file.take(bytes.end - bytes.start));
                body_bytes = send_body(part, coding, &mut send).await?;
            }
            (head.status, wire(&framed) + body_bytes)
        }
    };
    send.finish()?;
    // Wait for the peer to read the last bytes. Without it, a connection that
    // closes at once can lose the tail of the stream.
    send.stopped().await.ok();
    Ok(Served {
        method: request.method,
        path: request.path,
        status,
        bytes,
    })
}

/// The length of a framed head, as bytes on the wire.
fn wire(framed: &[u8]) -> u64 {
    u64::try_from(framed.len()).unwrap_or(u64::MAX)
}

/// 1 unidirectional stream for the life of the connection, with 1 framed
/// [`Change`] per batch of edits.
async fn push_changes(connection: Connection, mut changes: broadcast::Receiver<Change>) {
    let Ok(mut send) = connection.open_uni().await else {
        return;
    };
    loop {
        let change = match changes.recv().await {
            Ok(change) => change,
            // Some batches are lost: say that something changed.
            Err(broadcast::error::RecvError::Lagged(_)) => Change { paths: vec![] },
            Err(broadcast::error::RecvError::Closed) => return,
        };
        let Ok(frame) = encode_head(&change) else {
            continue;
        };
        if send.write_all(&frame).await.is_err() {
            return;
        }
    }
}

/// The request body is the rest of the stream after the head.
async fn proxy_exchange(
    upstream: &Upstream,
    mut send: SendStream,
    mut recv: RecvStream,
) -> Result<Served> {
    let request: RequestHead = read_head(&mut recv).await.context("read the request")?;
    tracing::info!(method = %request.method, path = %request.path, "request");
    let reply = upstream.answer(&request, recv).await;
    let framed = encode_head(&reply.head)?;
    send.write_all(&framed).await?;
    let mut body_bytes = 0;
    if request.method != "HEAD" {
        body_bytes = match reply.body {
            ReplyBody::Fixed(body) => send_body(body.as_slice(), None, &mut send).await?,
            ReplyBody::Stream { reader, coding } => send_body(reader, coding, &mut send).await?,
        };
    }
    send.finish()?;
    send.stopped().await.ok();
    Ok(Served {
        method: request.method,
        path: request.path,
        status: reply.head.status,
        bytes: wire(&framed) + body_bytes,
    })
}

/// Brotli quality 5 and gzip level 6: the body is compressed at request
/// time, so speed counts as much as size. Returns the bytes sent: after the
/// compression, as on the wire.
async fn send_body(
    body: impl AsyncBufRead + Unpin,
    coding: Option<Coding>,
    send: &mut SendStream,
) -> Result<u64> {
    let body_bytes = match coding {
        None => tokio::io::copy_buf(&mut { body }, send).await?,
        Some(Coding::Br) => {
            let mut encoder = BrotliEncoder::with_quality(body, Level::Precise(5));
            tokio::io::copy(&mut encoder, send).await?
        }
        Some(Coding::Gzip) => {
            let mut encoder = GzipEncoder::with_quality(body, Level::Precise(6));
            tokio::io::copy(&mut encoder, send).await?
        }
    };
    Ok(body_bytes)
}
