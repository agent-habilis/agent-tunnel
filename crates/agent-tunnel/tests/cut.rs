//! A body that stops early must fail at the other end. It must never look complete.

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use agent_tunnel::origin::Origin;
use agent_tunnel::provider::{Provider, ProviderOpts, Reach};
use agent_tunnel::site::Site;
use agent_tunnel::target::Target;
use agent_tunnel::upstream::Upstream;
use agent_tunnel_proto::{
    CUT_BODY, HTTP_ALPN, ProtoError, RequestHead, ResponseHead, encode_head, read_head,
};
use anyhow::Result;
use habilis_network_iroh_webrtc_transport::IceConfig;
use habilis_network_iroh_webrtc_transport::iroh::endpoint::{
    Connection, ReadError, ReadExactError, ReadToEndError, VarInt, presets,
};
use habilis_network_iroh_webrtc_transport::iroh::{Endpoint, RelayMode};
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
use tokio::net::{TcpListener, TcpStream};

/// A local server that answers each connection with `response`, then closes it.
/// Returns its port and the number of connections that it got.
async fn server_that_sends(response: Vec<u8>) -> Result<(u16, Arc<AtomicUsize>)> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let port = listener.local_addr()?.port();
    let hits = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&hits);
    tokio::spawn(async move {
        while let Ok((mut stream, _)) = listener.accept().await {
            counted.fetch_add(1, Ordering::SeqCst);
            let response = response.clone();
            tokio::spawn(async move {
                read_request(&mut stream).await;
                stream.write_all(&response).await.ok();
                stream.shutdown().await.ok();
            });
        }
    });
    Ok((port, hits))
}

/// Read up to the end of the request head, however the bytes arrive.
async fn read_request(stream: &mut TcpStream) {
    let mut head = Vec::new();
    let mut chunk = [0; 1024];
    while !head.windows(4).any(|window| window == b"\r\n\r\n") {
        match stream.read(&mut chunk).await {
            Ok(0) | Err(_) => return,
            Ok(count) => head.extend_from_slice(&chunk[..count]),
        }
    }
}

fn body_64_kib() -> Vec<u8> {
    vec![b'a'; 0x10000]
}

fn response(headers: &str, body: &[u8]) -> Vec<u8> {
    let mut response =
        format!("HTTP/1.1 200 OK\r\nconnection: close\r\n{headers}\r\n").into_bytes();
    response.extend_from_slice(body);
    response
}

/// 1 chunk of 64 KiB, and no last chunk.
fn cut_chunked(content_type: &str) -> Vec<u8> {
    let mut body = b"10000\r\n".to_vec();
    body.extend_from_slice(&body_64_kib());
    body.extend_from_slice(b"\r\n");
    response(
        &format!("content-type: {content_type}\r\ntransfer-encoding: chunked\r\n"),
        &body,
    )
}

async fn provider(origin: Origin) -> Result<Provider> {
    let provider = Provider::spawn(ProviderOpts {
        origin,
        changes: None,
        reach: Reach::Local,
        ice: IceConfig::host_only(),
    })
    .await?;
    Ok(provider)
}

async fn port_provider(port: u16) -> Result<Provider> {
    let target: Target = port.to_string().parse().map_err(anyhow::Error::msg)?;
    provider(Origin::Port(Box::new(Upstream::new(target)))).await
}

async fn connect(provider: &Provider) -> Result<(Endpoint, Connection)> {
    let client = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Disabled)
        .bind()
        .await?;
    let address = provider.endpoint().addr();
    let connection = client.connect(address, HTTP_ALPN).await?;
    Ok((client, connection))
}

fn header(name: &str, value: &str) -> (String, String) {
    (name.into(), value.into())
}

fn get(path: &str, headers: Vec<(String, String)>) -> RequestHead {
    RequestHead {
        method: "GET".into(),
        path: path.into(),
        headers,
    }
}

/// The whole exchange, as the viewer reads it: the head, then the body to its end.
async fn exchange(connection: &Connection, request: RequestHead) -> Result<Vec<u8>> {
    let (mut send, mut recv) = connection.open_bi().await?;
    send.write_all(&encode_head(&request)?).await?;
    send.finish()?;
    let _: ResponseHead = read_head(&mut recv).await?;
    Ok(recv.read_to_end(1 << 26).await?)
}

/// The code of the stream reset that ended the read, in the head or in the body.
fn reset_code(error: &anyhow::Error) -> Option<VarInt> {
    error.chain().find_map(|cause| {
        match (
            cause.downcast_ref::<ProtoError>(),
            cause.downcast_ref::<ReadToEndError>(),
        ) {
            (Some(ProtoError::HeadRead(ReadExactError::ReadError(ReadError::Reset(code)))), _)
            | (_, Some(ReadToEndError::Read(ReadError::Reset(code)))) => Some(*code),
            _ => None,
        }
    })
}

fn assert_cut(outcome: Result<Vec<u8>>) {
    match outcome {
        Ok(body) => panic!("a cut body arrived as complete, {} bytes", body.len()),
        Err(error) => assert_eq!(
            reset_code(&error),
            Some(VarInt::from_u32(CUT_BODY)),
            "a cut body must reach the viewer as a failed fetch, with the reset code CUT_BODY: {error:?}"
        ),
    }
}

async fn cut_port_answer(answer: Vec<u8>, headers: Vec<(String, String)>) -> Result<()> {
    let (port, _) = server_that_sends(answer).await?;
    let provider = port_provider(port).await?;
    let (_client, connection) = connect(&provider).await?;

    assert_cut(exchange(&connection, get("/", headers)).await);

    connection.close(0u32.into(), b"done");
    provider.shutdown().await?;
    Ok(())
}

#[tokio::test]
async fn a_body_shorter_than_its_content_length_fails() -> Result<()> {
    let headers = "content-type: application/octet-stream\r\ncontent-length: 1000000\r\n";
    cut_port_answer(response(headers, &body_64_kib()), vec![]).await
}

#[tokio::test]
async fn a_chunked_body_with_no_last_chunk_fails() -> Result<()> {
    cut_port_answer(cut_chunked("application/octet-stream"), vec![]).await
}

/// No length and no chunks: only the close ends the body, so only a reset of the
/// local connection shows the cut.
#[tokio::test]
async fn a_close_delimited_body_that_ends_with_an_error_fails() -> Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let port = listener.local_addr()?.port();
    tokio::spawn(async move {
        let Ok((mut stream, _)) = listener.accept().await else {
            return;
        };
        read_request(&mut stream).await;
        let headers = "content-type: application/octet-stream\r\n";
        stream
            .write_all(&response(headers, &body_64_kib()))
            .await
            .ok();
        // A reset discards what the peer did not read yet.
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        stream.set_zero_linger().ok();
    });
    let provider = port_provider(port).await?;
    let (_client, connection) = connect(&provider).await?;

    assert_cut(exchange(&connection, get("/", vec![])).await);

    connection.close(0u32.into(), b"done");
    provider.shutdown().await?;
    Ok(())
}

#[tokio::test]
async fn a_cut_event_stream_fails() -> Result<()> {
    cut_port_answer(cut_chunked("text/event-stream"), vec![]).await
}

#[tokio::test]
async fn a_cut_compressed_body_fails() -> Result<()> {
    let accept = vec![("accept-encoding".into(), "gzip".into())];
    cut_port_answer(cut_chunked("text/plain"), accept).await
}

#[tokio::test]
async fn a_file_that_shrinks_during_the_send_fails() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("big.bin");
    std::fs::write(&path, vec![7u8; 32 << 20])?;
    let provider = provider(Origin::Folder(Site::open(dir.path())?)).await?;
    let (_client, connection) = connect(&provider).await?;

    let (mut send, mut recv) = connection.open_bi().await?;
    send.write_all(&encode_head(&get("/big.bin", vec![]))?)
        .await?;
    send.finish()?;
    let _: ResponseHead = read_head(&mut recv).await?;
    // The stream window holds the provider far from the end of the file.
    std::fs::File::options()
        .write(true)
        .open(&path)?
        .set_len(1 << 20)?;
    assert_cut(recv.read_to_end(1 << 26).await.map_err(Into::into));

    connection.close(0u32.into(), b"done");
    provider.shutdown().await?;
    Ok(())
}

#[tokio::test]
async fn a_reset_upload_does_not_reach_the_local_server() -> Result<()> {
    let (port, hits) = server_that_sends(response("content-length: 0\r\n", b"")).await?;
    let provider = port_provider(port).await?;
    let (_client, connection) = connect(&provider).await?;

    // The provider accepts no stream before its path settles (up to 3 s on an ip path), and a
    // reset discards the head that it has not read. An answer to a GET shows that it accepts now.
    exchange(&connection, get("/", vec![])).await?;
    let warm_up_hits = hits.load(Ordering::SeqCst);
    assert_eq!(
        warm_up_hits, 1,
        "the warm-up GET reaches the local server once"
    );

    let (mut send, mut recv) = connection.open_bi().await?;
    let request = RequestHead {
        method: "POST".into(),
        path: "/upload".into(),
        headers: vec![],
    };
    send.write_all(&encode_head(&request)?).await?;
    send.write_all(&[b'a'; 1000]).await?;
    // Let the head arrive: a reset discards what is not delivered yet.
    tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    send.reset(1u32.into())?;

    let head: ResponseHead = read_head(&mut recv).await?;
    assert_eq!(
        head.status, 400,
        "the provider answers 400 to an upload that the viewer reset: a cut request is refused, not forwarded"
    );
    assert_eq!(
        hits.load(Ordering::SeqCst) - warm_up_hits,
        0,
        "the upload reached the local server"
    );

    connection.close(0u32.into(), b"done");
    provider.shutdown().await?;
    Ok(())
}

#[tokio::test]
async fn an_upload_shorter_than_its_content_length_is_not_forwarded() -> Result<()> {
    let (port, hits) = server_that_sends(response("content-length: 0\r\n", b"")).await?;
    let provider = port_provider(port).await?;
    let (_client, connection) = connect(&provider).await?;

    // The provider accepts no stream before its path settles: a GET shows that it accepts now.
    exchange(&connection, get("/", vec![])).await?;
    let warm_up_hits = hits.load(Ordering::SeqCst);

    // The head says 8 bytes, and the stream ends with 0: a browser that lost the body, as Safari
    // does for a form that it posts. The local server would wait for the 8 bytes.
    let headers = vec![
        header("content-type", "application/x-www-form-urlencoded"),
        header("content-length", "8"),
    ];
    let request = RequestHead {
        method: "POST".into(),
        path: "/login".into(),
        headers,
    };
    let (mut send, mut recv) = connection.open_bi().await?;
    send.write_all(&encode_head(&request)?).await?;
    send.finish()?;

    let head: ResponseHead = read_head(&mut recv).await?;
    assert_eq!(
        head.status, 400,
        "the provider answers 400 to an upload shorter than its content-length: the local server would wait for the rest"
    );
    assert_eq!(
        hits.load(Ordering::SeqCst) - warm_up_hits,
        0,
        "the request reached the local server"
    );

    connection.close(0u32.into(), b"done");
    provider.shutdown().await?;
    Ok(())
}
