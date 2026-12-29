//! A provider on loopback, and a client that dials it the way a browser does.

#![expect(
    clippy::shadow_unrelated,
    reason = "each step reads a fresh `(head, body)` response"
)]

use std::fs;
use std::path::Path;
use std::time::{Duration, Instant};

use agent_tunnel::http_acceptor::HttpAcceptor;
use agent_tunnel::origin::Origin;
use agent_tunnel::path;
use agent_tunnel::provider::{Provider, ProviderOpts, Reach};
use agent_tunnel::signal_acceptor;
use agent_tunnel::site::Site;
use agent_tunnel_proto::{HTTP_ALPN, RequestHead, ResponseHead, encode_head, read_head};
use anyhow::{Context as _, Result};
use brotli_decompressor::Decompressor;
use flate2::read::GzDecoder;
use habilis_network_iroh_webrtc_transport::iroh::endpoint::{Connection, presets};
use habilis_network_iroh_webrtc_transport::iroh::{
    Endpoint, EndpointAddr, RelayMode, SecretKey, TransportAddr,
};
use habilis_network_iroh_webrtc_transport::{
    IceConfig, WebRtcHandle, WebRtcTransport, custom_addr,
};
use tempfile::{TempDir, tempdir};

fn fixture() -> Result<TempDir> {
    let dir = tempdir()?;
    fs::write(dir.path().join("index.html"), "<h1>home</h1>")?;
    // Larger than 1 read chunk and 1 QUIC flow-control window step.
    let big: Vec<u8> = (0..300_000u32).map(|i| (i % 251) as u8).collect();
    fs::write(dir.path().join("big.bin"), big)?;
    Ok(dir)
}

async fn provider(root: &Path) -> Result<Provider> {
    let provider = Provider::spawn(ProviderOpts {
        origin: Origin::Folder(Site::open(root)?),
        changes: None,
        reach: Reach::Local,
        ice: IceConfig::host_only(),
    })
    .await?;
    Ok(provider)
}

async fn get(connection: &Connection, path: &str) -> Result<(ResponseHead, Vec<u8>)> {
    get_with(connection, path, vec![]).await
}

async fn get_with(
    connection: &Connection,
    path: &str,
    headers: Vec<(String, String)>,
) -> Result<(ResponseHead, Vec<u8>)> {
    request(connection, "GET", path, headers).await
}

async fn request(
    connection: &Connection,
    method: &str,
    path: &str,
    headers: Vec<(String, String)>,
) -> Result<(ResponseHead, Vec<u8>)> {
    let (mut send, mut recv) = connection.open_bi().await?;
    let request = RequestHead {
        method: method.into(),
        path: path.into(),
        headers,
    };
    send.write_all(&encode_head(&request)?).await?;
    send.finish()?;
    let head: ResponseHead = read_head(&mut recv).await?;
    let body = recv.read_to_end(1 << 20).await?;
    Ok((head, body))
}

#[tokio::test]
async fn a_native_client_gets_files_over_quic() -> Result<()> {
    let dir = fixture()?;
    let provider = provider(dir.path()).await?;

    let client = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Disabled)
        .bind()
        .await?;
    let connection = client
        .connect(provider.endpoint().addr(), HTTP_ALPN)
        .await?;

    let (head, body) = get(&connection, "/").await?;
    assert_eq!(head.status, 200, "the root serves index.html");
    assert_eq!(body, b"<h1>home</h1>", "the body is index.html as on disk");

    let (head, body) = get(&connection, "/big.bin").await?;
    assert_eq!(head.status, 200, "a file of 300 kB is served");
    assert_eq!(
        body,
        fs::read(dir.path().join("big.bin"))?,
        "a body over several reads and flow-control steps arrives whole"
    );

    let (head, _) = get(&connection, "/missing.css").await?;
    assert_eq!(head.status, 404, "a file not on disk");

    // A range past the first read chunk, so the seek and the length both count.
    let range = vec![("range".into(), "bytes=100000-200009".into())];
    let (head, body) = get_with(&connection, "/big.bin", range).await?;
    assert_eq!(head.status, 206, "a range gets a partial answer");
    assert_eq!(
        body,
        fs::read(dir.path().join("big.bin"))?[100_000..200_010],
        "the range starts at its seek and holds its length"
    );

    let (head, _) = get(&connection, "/../secret").await?;
    assert_eq!(head.status, 400, "a path out of the root is refused");

    connection.close(0u32.into(), b"done");
    Ok(provider.shutdown().await?)
}

#[tokio::test]
async fn a_client_with_no_webrtc_path_gets_its_first_answer_at_once() -> Result<()> {
    let dir = fixture()?;
    let provider = provider(dir.path()).await?;

    let client = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Disabled)
        .bind()
        .await?;
    let connection = client
        .connect(provider.endpoint().addr(), HTTP_ALPN)
        .await?;

    let connected = Instant::now();
    let (head, _) = get(&connection, "/").await?;
    let waited = connected.elapsed();
    assert_eq!(
        head.status, 200,
        "no wait for the path label stands before the answer"
    );
    assert!(
        waited < Duration::from_secs(2),
        "the path label held the first answer back for {waited:?}"
    );

    connection.close(0u32.into(), b"done");
    Ok(provider.shutdown().await?)
}

#[tokio::test]
async fn a_client_that_leaves_before_the_path_settles_ends_the_accept_at_once() -> Result<()> {
    use habilis_network_iroh_webrtc_transport::iroh::protocol::ProtocolHandler as _;

    let dir = fixture()?;
    let server = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Disabled)
        .alpns(vec![HTTP_ALPN.to_vec()])
        .bind()
        .await?;
    let client = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Disabled)
        .bind()
        .await?;
    let handle = WebRtcHandle::new(WebRtcTransport::new(server.id()));
    let acceptor = HttpAcceptor::new(Origin::Folder(Site::open(dir.path())?), handle, None);
    let incoming = async { anyhow::Ok(server.accept().await.context("a client")?.await?) };
    let dialed = async { anyhow::Ok(client.connect(server.addr(), HTTP_ALPN).await?) };
    let (accepted, connection) = tokio::try_join!(incoming, dialed)?;
    connection.close(0u32.into(), b"gone");

    let started = Instant::now();
    acceptor.accept(accepted).await?;
    let waited = started.elapsed();
    assert!(
        waited < Duration::from_secs(2),
        "the accept of a client that left ran {waited:?}"
    );
    Ok(())
}

fn header<'a>(head: &'a ResponseHead, name: &str) -> Option<&'a str> {
    let found = head
        .headers
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(name));
    found.map(|(_, value)| value.as_str())
}

fn accept(value: &str) -> Vec<(String, String)> {
    vec![("accept-encoding".into(), value.into())]
}

fn decode(coding: Option<&str>, body: &[u8]) -> Result<Vec<u8>> {
    use std::io::Read as _;

    let mut out = Vec::new();
    match coding {
        Some("gzip") => {
            GzDecoder::new(body).read_to_end(&mut out)?;
        }
        Some("br") => {
            Decompressor::new(body, 4096).read_to_end(&mut out)?;
        }
        None => out.extend_from_slice(body),
        Some(other) => panic!("no decoder for {other}"),
    }
    Ok(out)
}

#[tokio::test]
async fn text_goes_out_compressed_as_the_client_accepts() -> Result<()> {
    let dir = fixture()?;
    let lines: Vec<String> = (0..20_000).map(|i| format!("let v{i} = {i};\n")).collect();
    let script = lines.concat();
    fs::write(dir.path().join("app.js"), &script)?;
    fs::create_dir(dir.path().join("docs"))?;
    for i in 0..40 {
        fs::write(dir.path().join("docs").join(format!("note-{i}.txt")), "x")?;
    }
    let provider = provider(dir.path()).await?;
    let client = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Disabled)
        .bind()
        .await?;
    let connection = client
        .connect(provider.endpoint().addr(), HTTP_ALPN)
        .await?;

    for (accepted, coding) in [("br, gzip", Some("br")), ("gzip", Some("gzip")), ("", None)] {
        let (head, body) = get_with(&connection, "/app.js", accept(accepted)).await?;
        assert_eq!(head.status, 200, "app.js for accept-encoding {accepted:?}");
        assert_eq!(
            header(&head, "content-encoding"),
            coding,
            "the best coding of {accepted:?}"
        );
        assert_eq!(
            header(&head, "vary"),
            Some("accept-encoding"),
            "a cache keys the answer by accept-encoding, also for {accepted:?}"
        );
        if coding.is_some() {
            assert_eq!(
                header(&head, "content-length"),
                None,
                "a compressed body is streamed, its length unknown, for {accepted:?}"
            );
            assert!(
                body.len() * 4 < script.len(),
                "the repetitive script shrinks to under a quarter, got {} B of {} B",
                body.len(),
                script.len()
            );
        }
        assert_eq!(
            decode(coding, &body)?,
            script.as_bytes(),
            "the body decodes to the file, for {accepted:?}"
        );
    }

    // The listing is built in memory: the other body path.
    let (head, body) = get_with(&connection, "/docs/", accept("gzip")).await?;
    assert_eq!(
        header(&head, "content-encoding"),
        Some("gzip"),
        "a listing of 40 rows is compressed too"
    );
    let html = String::from_utf8(decode(Some("gzip"), &body)?)?;
    assert!(
        html.contains("note-39.txt"),
        "the listing decodes with its last row: {html}"
    );

    // A range, a HEAD, and a type that is compressed already stay identity.
    let mut ranged = accept("br");
    ranged.push(("range".into(), "bytes=0-99".into()));
    let (head, body) = get_with(&connection, "/app.js", ranged).await?;
    assert_eq!(
        (head.status, header(&head, "content-encoding")),
        (206, None),
        "a range is of the plain bytes, so it is not compressed"
    );
    assert_eq!(
        body,
        script.as_bytes()[..100],
        "the range is the first 100 plain bytes"
    );

    let (head, body) = request(&connection, "HEAD", "/app.js", accept("br")).await?;
    assert_eq!(
        header(&head, "content-encoding"),
        None,
        "a HEAD has no body to compress"
    );
    assert_eq!(
        header(&head, "content-length"),
        Some(script.len().to_string().as_str()),
        "a HEAD gives the plain length of the file"
    );
    assert_eq!(body, b"", "a HEAD has no body");

    let (head, body) = get_with(&connection, "/big.bin", accept("br")).await?;
    assert_eq!(
        header(&head, "content-encoding"),
        None,
        "a .bin is not a compressible type"
    );
    assert_eq!(body.len(), 300_000, "the .bin arrives as it is on disk");

    connection.close(0u32.into(), b"done");
    Ok(provider.shutdown().await?)
}

#[tokio::test]
async fn a_client_on_webrtc_gets_files_in_parallel() -> Result<()> {
    let dir = fixture()?;
    let provider = provider(dir.path()).await?;

    // The browser's 2-endpoint setup: 1 key; a signal endpoint that reaches
    // the provider some other way, and a data endpoint with WebRTC only, so
    // the HTTP dial has no other path to settle on.
    let key = SecretKey::generate();
    let local = key.public();
    let handle = WebRtcHandle::new(WebRtcTransport::new(local));

    let signalling = Endpoint::builder(presets::Minimal)
        .secret_key(key.clone())
        .relay_mode(RelayMode::Disabled)
        .bind()
        .await?;
    let remote = Box::pin(signal_acceptor::dial(
        &signalling,
        provider.endpoint().addr(),
        local,
        &handle,
        &IceConfig::host_only(),
    ))
    .await?;

    let transport = handle.transport();
    let preset = transport.preset();
    let selector = handle.path_selector();
    let data = Endpoint::builder(preset)
        .secret_key(key)
        .path_selector(selector)
        .bind()
        .await?;
    let target = EndpointAddr::from_parts(remote, [TransportAddr::Custom(custom_addr(remote))]);
    let connection = data.connect(target, HTTP_ALPN).await?;
    assert_eq!(
        path::settled_label(&connection).await,
        "webrtc",
        "the data endpoint has no path but the data channel"
    );

    let (home, big) = tokio::join!(get(&connection, "/"), get(&connection, "/big.bin"));
    let (head, body) = home?;
    assert_eq!(head.status, 200, "the root, beside a large file");
    assert_eq!(body, b"<h1>home</h1>", "the root arrives whole over WebRTC");
    let (head, body) = big?;
    assert_eq!(head.status, 200, "the large file, beside the root");
    assert_eq!(
        body.len(),
        300_000,
        "the large file arrives whole over WebRTC"
    );

    connection.close(0u32.into(), b"done");
    Ok(provider.shutdown().await?)
}

/// Needs the internet: the provider publishes to pkarr, and the client finds
/// it from its endpoint id alone, with no relay and no address.
#[tokio::test]
#[ignore = "needs the internet"]
async fn a_client_finds_the_provider_by_id_alone() -> Result<()> {
    use habilis_network_iroh_webrtc_transport::iroh::address_lookup::PkarrResolver;

    let dir = fixture()?;
    let provider = Provider::spawn(ProviderOpts {
        origin: Origin::Folder(Site::open(dir.path())?),
        changes: None,
        reach: Reach::Internet {
            relays: agent_tunnel_proto::relay_list(),
        },
        ice: IceConfig::default(),
    })
    .await?;

    let client = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::custom(agent_tunnel_proto::relay_list()))
        .address_lookup(PkarrResolver::n0_dns())
        .bind()
        .await?;
    let started = Instant::now();
    let connection = client
        .connect(EndpointAddr::new(provider.endpoint().id()), HTTP_ALPN)
        .await?;
    println!("found by id in {:?}", started.elapsed());

    let (head, body) = get(&connection, "/").await?;
    assert_eq!(head.status, 200, "the root, over a connection found by id");
    assert_eq!(body, b"<h1>home</h1>", "the root arrives whole");

    connection.close(0u32.into(), b"done");
    Ok(provider.shutdown().await?)
}
