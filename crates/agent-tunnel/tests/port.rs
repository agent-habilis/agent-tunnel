//! A provider of a local port: each tunnel exchange reaches a local HTTP
//! server.

#![expect(
    clippy::shadow_unrelated,
    reason = "each step reads a fresh `(head, body)` response"
)]

use agent_tunnel::origin::Origin;
use agent_tunnel::provider::{Provider, ProviderOpts, Reach};
use agent_tunnel::proxy::{Target, Upstream};
use agent_tunnel_proto::{HTTP_ALPN, RequestHead, ResponseHead, encode_head, read_head};
use anyhow::Result;
use habilis_network_iroh_webrtc_transport::IceConfig;
use habilis_network_iroh_webrtc_transport::iroh::endpoint::{Connection, presets};
use habilis_network_iroh_webrtc_transport::iroh::{Endpoint, RelayMode};
use tokio::io::{AsyncBufReadExt as _, AsyncReadExt as _, AsyncWriteExt as _, BufReader};
use tokio::net::TcpListener;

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
        self.headers
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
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
            tokio::spawn(async move {
                let mut stream = BufReader::new(stream);
                let mut seen = Seen::default();
                let mut line = String::new();
                stream.read_line(&mut line).await.unwrap();
                let mut parts = line.split_whitespace();
                seen.method = parts.next().unwrap_or_default().to_owned();
                seen.path = parts.next().unwrap_or_default().to_owned();
                loop {
                    line.clear();
                    stream.read_line(&mut line).await.unwrap();
                    let Some((name, value)) = line.trim_end().split_once(':') else {
                        break;
                    };
                    seen.headers
                        .push((name.to_owned(), value.trim().to_owned()));
                }
                if let Some(length) = seen.header("content-length") {
                    seen.body = vec![0; length.parse().unwrap()];
                    stream.read_exact(&mut seen.body).await.unwrap();
                }
                let (status, extra, body) = match seen.path.as_str() {
                    "/echo" => (
                        "200 OK",
                        String::new(),
                        format!(
                            "{} {} origin={} referer={} body={}",
                            seen.method,
                            seen.path,
                            seen.header("origin").unwrap_or("-"),
                            seen.header("referer").unwrap_or("-"),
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
                stream
                    .get_mut()
                    .write_all(response.as_bytes())
                    .await
                    .unwrap();
            });
        }
    });
    Ok(port)
}

async fn provider(target: &str) -> Result<Provider> {
    let target: Target = target.parse().map_err(anyhow::Error::msg)?;
    Provider::spawn(ProviderOpts {
        origin: Origin::Port(Upstream::new(target)),
        changes: None,
        reach: Reach::Local,
        ice: IceConfig::host_only(),
    })
    .await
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
    head.headers
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))
        .map(|(_, value)| value.as_str())
}

#[tokio::test]
async fn requests_reach_the_local_server() -> Result<()> {
    let port = local_server().await?;
    let provider = provider(&format!("127.0.0.1:{port}")).await?;
    let (_client, connection) = connect(&provider).await?;

    let (head, body) = request(&connection, "GET", "/a/b?c=1", vec![], b"").await?;
    assert_eq!(head.status, 200);
    assert_eq!(body, b"hello /a/b?c=1");

    let headers = vec![
        ("origin".into(), "https://agent-tunnel.net".into()),
        (
            "referer".into(),
            "https://agent-tunnel.net/app/_site/h/f/".into(),
        ),
        ("content-type".into(), "application/json".into()),
    ];
    let (head, body) = request(&connection, "POST", "/echo", headers, b"{\"n\":1}").await?;
    assert_eq!(head.status, 200);
    assert_eq!(
        String::from_utf8(body)?,
        format!("POST /echo origin=http://127.0.0.1:{port} referer=- body={{\"n\":1}}")
    );

    connection.close(0u32.into(), b"done");
    provider.shutdown().await
}

#[tokio::test]
async fn a_redirect_to_the_server_itself_becomes_a_path() -> Result<()> {
    let port = local_server().await?;
    let provider = provider(&port.to_string()).await?;
    let (_client, connection) = connect(&provider).await?;

    let (head, _) = request(&connection, "GET", "/redirect", vec![], b"").await?;
    assert_eq!(head.status, 302);
    assert_eq!(header(&head, "location"), Some("/done?x=1"));

    connection.close(0u32.into(), b"done");
    provider.shutdown().await
}

#[tokio::test]
async fn text_from_the_server_goes_out_compressed() -> Result<()> {
    let port = local_server().await?;
    let provider = provider(&port.to_string()).await?;
    let (_client, connection) = connect(&provider).await?;

    let accept = vec![("accept-encoding".into(), "gzip".into())];
    let (head, body) = request(&connection, "GET", "/big", accept, b"").await?;
    assert_eq!(head.status, 200);
    assert_eq!(header(&head, "content-encoding"), Some("gzip"));
    assert_eq!(header(&head, "content-length"), None);
    let mut text = String::new();
    std::io::Read::read_to_string(
        &mut flate2::read::GzDecoder::new(body.as_slice()),
        &mut text,
    )?;
    assert_eq!(text, "agent-tunnel ".repeat(5000));

    connection.close(0u32.into(), b"done");
    provider.shutdown().await
}

#[tokio::test]
async fn no_local_server_gets_a_502() -> Result<()> {
    // Bind and drop: a port that nothing listens on.
    let port = TcpListener::bind("127.0.0.1:0").await?.local_addr()?.port();
    let provider = provider(&format!("127.0.0.1:{port}")).await?;
    let (_client, connection) = connect(&provider).await?;

    let (head, body) = request(&connection, "GET", "/", vec![], b"").await?;
    assert_eq!(head.status, 502);
    assert!(String::from_utf8(body)?.contains(&format!("nothing answers on 127.0.0.1:{port}")));

    connection.close(0u32.into(), b"done");
    provider.shutdown().await
}
