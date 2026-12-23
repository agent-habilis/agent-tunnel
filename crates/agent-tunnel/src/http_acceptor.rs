//! [`HTTP_ALPN`](agent_tunnel_proto::HTTP_ALPN): 1 connection per browser,
//! 1 bidirectional stream per request.

use std::io::SeekFrom;

use agent_tunnel_proto::{CUT_BODY, Change, RequestHead, encode_head, read_head};
use anyhow::{Context as _, Result, ensure};
use async_compression::Level;
use async_compression::tokio::bufread::{BrotliEncoder, GzipEncoder};
use habilis_network_iroh_webrtc_transport::WebRtcHandle;
use habilis_network_iroh_webrtc_transport::iroh::endpoint::{Connection, RecvStream, SendStream};
use habilis_network_iroh_webrtc_transport::iroh::protocol::{AcceptError, ProtocolHandler};
use tokio::io::{AsyncBufRead, AsyncReadExt as _, AsyncSeekExt as _, BufReader};
use tokio::sync::broadcast;

use crate::coding::Coding;
use crate::encoding;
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
}

impl HttpAcceptor {
    /// A handler that answers from `origin`, and pushes `changes` to each
    /// viewer.
    #[must_use]
    pub fn new(
        origin: Origin,
        handle: WebRtcHandle,
        changes: Option<broadcast::Sender<Change>>,
    ) -> Self {
        Self {
            origin,
            handle,
            changes,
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
        println!(
            "+ {} connected over {}",
            remote.fmt_short(),
            path::settled_label(&connection).await
        );
        loop {
            let Ok((send, recv)) = connection.accept_bi().await else {
                break;
            };
            let origin = self.origin.clone();
            tokio::spawn(answer(origin, send, recv));
        }
        if let Some(pusher) = pusher {
            pusher.abort();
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

/// 1 exchange, from the origin: a file of the folder, or the local server.
async fn answer(origin: Origin, mut send: SendStream, recv: RecvStream) {
    let result = match &origin {
        Origin::Folder(site) => exchange(site, &mut send, recv).await,
        Origin::Port(upstream) => proxy_exchange(upstream, &mut send, recv).await,
    };
    if let Err(error) = end(send, result).await {
        tracing::debug!(%error, "an exchange failed");
    }
}

/// Finish the stream of a whole response. Reset the stream of a cut one.
async fn end(mut send: SendStream, outcome: Result<()>) -> Result<()> {
    if let Err(error) = outcome {
        send.reset(CUT_BODY.into()).ok();
        return Err(error);
    }
    send.finish()?;
    // Wait for the peer to read the last bytes. Without it, a connection that
    // closes at once can lose the tail of the stream.
    send.stopped().await.ok();
    Ok(())
}

async fn exchange(site: &Site, send: &mut SendStream, mut recv: RecvStream) -> Result<()> {
    let request: RequestHead = read_head(&mut recv).await.context("read the request")?;
    tracing::info!(method = %request.method, path = %request.path, "request");
    match site.answer(&request).await {
        Answer::Fixed { mut head, body } => {
            let coding = encoding::apply(&request, &mut head);
            send.write_all(&encode_head(&head)?).await?;
            send_body(body.as_slice(), coding, send).await?;
        }
        Answer::File {
            mut head,
            path,
            bytes,
            body,
        } => {
            let coding = encoding::apply(&request, &mut head);
            send.write_all(&encode_head(&head)?).await?;
            if body {
                let mut file = tokio::fs::File::open(&path)
                    .await
                    .with_context(|| format!("open {}", path.display()))?;
                file.seek(SeekFrom::Start(bytes.start)).await?;
                let mut part = BufReader::new(file.take(bytes.end - bytes.start));
                send_body(&mut part, coding, send).await?;
                let missing = part.get_ref().limit();
                ensure!(
                    missing == 0,
                    "{} ends {missing} bytes early",
                    path.display()
                );
            }
        }
    }
    Ok(())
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
    send: &mut SendStream,
    mut recv: RecvStream,
) -> Result<()> {
    let request: RequestHead = read_head(&mut recv).await.context("read the request")?;
    tracing::info!(method = %request.method, path = %request.path, "request");
    let reply = upstream.answer(&request, recv).await;
    send.write_all(&encode_head(&reply.head)?).await?;
    if request.method != "HEAD" {
        match reply.body {
            ReplyBody::Fixed(body) => send_body(body.as_slice(), None, send).await?,
            ReplyBody::Stream { reader, coding } => send_body(reader, coding, send).await?,
        }
    }
    Ok(())
}

/// Brotli quality 5 and gzip level 6: the body is compressed at request
/// time, so speed counts as much as size.
async fn send_body(
    body: impl AsyncBufRead + Unpin,
    coding: Option<Coding>,
    send: &mut SendStream,
) -> Result<()> {
    match coding {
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
    Ok(())
}
