//! A provider of a local port: each tunnel exchange reaches a local HTTP
//! server.

#![expect(
    clippy::shadow_unrelated,
    reason = "each step reads a fresh `(head, body)` response"
)]

use std::sync::Arc;

use agent_tunnel::monitor::{Echo, Monitor};
use agent_tunnel::origin::Origin;
use agent_tunnel::provider::{Provider, ProviderOpts, Reach};
use agent_tunnel::target::Target;
use agent_tunnel::upstream::Upstream;
use agent_tunnel_proto::{HTTP_ALPN, RequestHead, ResponseHead, encode_head, read_head};
use anyhow::Result;
use habilis_network_iroh_webrtc_transport::IceConfig;
use habilis_network_iroh_webrtc_transport::iroh::endpoint::{Connection, presets};
use habilis_network_iroh_webrtc_transport::iroh::{Endpoint, RelayMode};
use tokio::io::{AsyncBufReadExt as _, AsyncReadExt as _, AsyncWriteExt as _, BufReader};
use tokio::net::{TcpListener, TcpStream};

/// What the local server saw of 1 request.
#[derive(Debug, Default)]
struct Seen {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl Seen {
    fn header(&self, name: &str) -> Option<&str> {
        let found = self
            .headers
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name));
        found.map(|(_, value)| value.as_str())
    }
}

/// A tiny HTTP/1.1 server, 1 request per connection:
///
/// - `/echo` answers with what it saw, as text;
/// - `/redirect` sends a 302 to itself by its absolute URL;
/// - `/big` sends 64 KiB of text;
/// - anything else: `hello <path>`.
async fn local_server() -> Result<u16> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let port = listener.local_addr()?.port();
    tokio::spawn(async move {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                return;
            };
            tokio::spawn(serve(stream, port));
        }
    });
    Ok(port)
}

/// Answer 1 connection, and report a failure: a spawned task has no caller.
async fn serve(stream: TcpStream, port: u16) {
    if let Err(error) = answer(stream, port).await {
        eprintln!("the local server failed: {error:#}");
    }
}

/// Read 1 request: its line, its headers and a body of `content-length` bytes.
async fn read_request(stream: &mut BufReader<TcpStream>) -> Result<Seen> {
    let mut seen = Seen::default();
    let mut line = String::new();
    stream.read_line(&mut line).await?;
    let mut parts = line.split_whitespace();
    seen.method = parts.next().unwrap_or_default().to_owned();
    seen.path = parts.next().unwrap_or_default().to_owned();
    loop {
        line.clear();
        stream.read_line(&mut line).await?;
        let Some((name, value)) = line.trim_end().split_once(':') else {
            break;
        };
        seen.headers
            .push((name.to_owned(), value.trim().to_owned()));
    }
    if let Some(length) = seen.header("content-length") {
        seen.body = vec![0; length.parse()?];
        stream.read_exact(&mut seen.body).await?;
    }
    Ok(seen)
}

/// Answer 1 connection of [`local_server`], which listens on `port`.
async fn answer(stream: TcpStream, port: u16) -> Result<()> {
    let mut stream = BufReader::new(stream);
    let seen = read_request(&mut stream).await?;
    let origin = seen.header("origin").unwrap_or("-");
    let referer = seen.header("referer").unwrap_or("-");
    let (status, extra, body) = match seen.path.as_str() {
        "/echo" => (
            "200 OK",
            String::new(),
            format!(
                "{} {} origin={origin} referer={referer} body={}",
                seen.method,
                seen.path,
                String::from_utf8_lossy(&seen.body)
            ),
        ),
        "/redirect" => (
            "302 Found",
            format!("location: http://localhost:{port}/done?x=1\r\n"),
            String::new(),
        ),
        "/big" => ("200 OK", String::new(), "agent-tunnel ".repeat(5000)),
        path => ("200 OK", String::new(), format!("hello {path}")),
    };
    let response = format!(
        "HTTP/1.1 {status}\r\ncontent-type: text/plain\r\ncontent-length: {}\r\nconnection: close\r\n{extra}\r\n{body}",
        body.len()
    );
    stream.get_mut().write_all(response.as_bytes()).await?;
    Ok(())
}

async fn provider(target: &str) -> Result<Provider> {
    let target: Target = target
        .parse()
        .map_err(|error: String| anyhow::anyhow!(error))?;
    let provider = Provider::spawn(ProviderOpts {
        origin: Origin::Port(Upstream::new(target)),
        changes: None,
        reach: Reach::Local,
        ice: IceConfig::host_only(),
        monitor: Arc::new(Monitor::new(Echo::Silent)),
    })
    .await?;
    Ok(provider)
}

async fn connect(provider: &Provider) -> Result<(Endpoint, Connection)> {
    let client = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Disabled)
        .bind()
        .await?;
    let connection = client
        .connect(provider.endpoint().addr(), HTTP_ALPN)
        .await?;
    Ok((client, connection))
}

async fn request(
    connection: &Connection,
    method: &str,
    path: &str,
    headers: Vec<(String, String)>,
    body: &[u8],
) -> Result<(ResponseHead, Vec<u8>)> {
    let (mut send, mut recv) = connection.open_bi().await?;
    let head = RequestHead {
        method: method.into(),
        path: path.into(),
        headers,
    };
    send.write_all(&encode_head(&head)?).await?;
    send.write_all(body).await?;
    send.finish()?;
    let head: ResponseHead = read_head(&mut recv).await?;
    let body = recv.read_to_end(1 << 20).await?;
    Ok((head, body))
}

fn header<'a>(head: &'a ResponseHead, name: &str) -> Option<&'a str> {
    let found = head
        .headers
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(name));
    found.map(|(_, value)| value.as_str())
}

/// A header pair, as the request takes it.
fn pair(name: &str, value: &str) -> (String, String) {
    (name.to_owned(), value.to_owned())
}

#[tokio::test]
async fn requests_reach_the_local_server() -> Result<()> {
    let port = local_server().await?;
    let provider = provider(&format!("127.0.0.1:{port}")).await?;
    let (_client, connection) = connect(&provider).await?;

    let (head, body) = request(&connection, "GET", "/a/b?c=1", vec![], b"").await?;
    assert_eq!(head.status, 200, "the local server answers a GET");
    assert_eq!(
        body, b"hello /a/b?c=1",
        "the path and the query reach the server as sent"
    );

    let headers = vec![
        pair("origin", "https://agent-tunnel.net"),
        pair("referer", "https://agent-tunnel.net/share/_site/h/f/"),
        pair("content-type", "application/json"),
    ];
    let (head, body) = request(&connection, "POST", "/echo", headers, b"{\"n\":1}").await?;
    assert_eq!(head.status, 200, "the local server answers a POST");
    assert_eq!(
        String::from_utf8(body)?,
        format!("POST /echo origin=http://127.0.0.1:{port} referer=- body={{\"n\":1}}"),
        "the origin is the server's own, the tunnel's referer is dropped, and the body arrives"
    );

    connection.close(0u32.into(), b"done");
    Ok(provider.shutdown().await?)
}

#[tokio::test]
async fn a_redirect_to_the_server_itself_becomes_a_path() -> Result<()> {
    let port = local_server().await?;
    let provider = provider(&port.to_string()).await?;
    let (_client, connection) = connect(&provider).await?;

    let (head, _) = request(&connection, "GET", "/redirect", vec![], b"").await?;
    assert_eq!(head.status, 302, "the redirect passes through");
    assert_eq!(
        header(&head, "location"),
        Some("/done?x=1"),
        "an absolute URL to the server itself is cut to its path, which stays in the tunnel"
    );

    connection.close(0u32.into(), b"done");
    Ok(provider.shutdown().await?)
}

#[tokio::test]
async fn text_from_the_server_goes_out_compressed() -> Result<()> {
    let port = local_server().await?;
    let provider = provider(&port.to_string()).await?;
    let (_client, connection) = connect(&provider).await?;

    let accept = vec![pair("accept-encoding", "gzip")];
    let (head, body) = request(&connection, "GET", "/big", accept, b"").await?;
    assert_eq!(head.status, 200, "the local server answers /big");
    assert_eq!(
        header(&head, "content-encoding"),
        Some("gzip"),
        "64 KiB of text is compressed for a client that accepts gzip"
    );
    assert_eq!(
        header(&head, "content-length"),
        None,
        "the server's length is of the plain body, so it is dropped"
    );
    let mut text = String::new();
    std::io::Read::read_to_string(
        &mut flate2::read::GzDecoder::new(body.as_slice()),
        &mut text,
    )?;
    assert_eq!(
        text,
        "agent-tunnel ".repeat(5000),
        "the gzip body decodes to the server's text"
    );

    connection.close(0u32.into(), b"done");
    Ok(provider.shutdown().await?)
}

#[tokio::test]
async fn no_local_server_gets_a_502() -> Result<()> {
    // Bind and drop: a port that nothing listens on.
    let port = TcpListener::bind("127.0.0.1:0").await?.local_addr()?.port();
    let provider = provider(&format!("127.0.0.1:{port}")).await?;
    let (_client, connection) = connect(&provider).await?;

    let (head, body) = request(&connection, "GET", "/", vec![], b"").await?;
    assert_eq!(head.status, 502, "no server listens on port {port}");
    let page = String::from_utf8(body)?;
    assert!(
        page.contains(&format!("nothing answers on 127.0.0.1:{port}")),
        "the 502 page names the target: {page}"
    );

    connection.close(0u32.into(), b"done");
    Ok(provider.shutdown().await?)
}
