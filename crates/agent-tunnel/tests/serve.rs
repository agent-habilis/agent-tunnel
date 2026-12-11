//! A provider on loopback, and a client that dials it the way a browser does.

#![expect(
    clippy::shadow_unrelated,
    reason = "each step reads a fresh `(head, body)` response"
)]

use std::path::Path;

use agent_tunnel::origin::Origin;
use agent_tunnel::path::settled_label;
use agent_tunnel::provider::{Provider, ProviderOpts, Reach};
use agent_tunnel::signal;
use agent_tunnel::site::Site;
use agent_tunnel_proto::{HTTP_ALPN, RequestHead, ResponseHead, encode_head, read_head};
use anyhow::Result;
use habilis_network_iroh_webrtc_transport::iroh::endpoint::{Connection, presets};
use habilis_network_iroh_webrtc_transport::iroh::{
    Endpoint, EndpointAddr, RelayMode, SecretKey, TransportAddr,
};
use habilis_network_iroh_webrtc_transport::{
    IceConfig, WebRtcHandle, WebRtcTransport, custom_addr,
};

fn fixture() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("index.html"), "<h1>home</h1>").unwrap();
    // Larger than 1 read chunk and 1 QUIC flow-control window step.
    let big: Vec<u8> = (0..300_000u32).map(|i| (i % 251) as u8).collect();
    std::fs::write(dir.path().join("big.bin"), big).unwrap();
    dir
}

async fn provider(root: &Path) -> Result<Provider> {
    Provider::spawn(ProviderOpts {
        origin: Origin::Folder(Site::open(root)?),
        changes: None,
        reach: Reach::Local,
        ice: IceConfig::host_only(),
    })
    .await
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
    let dir = fixture();
    let provider = provider(dir.path()).await?;

    let client = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Disabled)
        .bind()
        .await?;
    let connection = client
        .connect(provider.endpoint().addr(), HTTP_ALPN)
        .await?;

    let (head, body) = get(&connection, "/").await?;
    assert_eq!(head.status, 200);
    assert_eq!(body, b"<h1>home</h1>");

    let (head, body) = get(&connection, "/big.bin").await?;
    assert_eq!(head.status, 200);
    assert_eq!(body, std::fs::read(dir.path().join("big.bin"))?);

    let (head, _) = get(&connection, "/missing.css").await?;
    assert_eq!(head.status, 404);

    // A range past the first read chunk, so the seek and the length both count.
    let range = vec![("range".into(), "bytes=100000-200009".into())];
    let (head, body) = get_with(&connection, "/big.bin", range).await?;
    assert_eq!(head.status, 206);
    assert_eq!(
        body,
        std::fs::read(dir.path().join("big.bin"))?[100_000..200_010]
    );

    let (head, _) = get(&connection, "/../secret").await?;
    assert_eq!(head.status, 400);

    connection.close(0u32.into(), b"done");
    provider.shutdown().await
}

fn header<'a>(head: &'a ResponseHead, name: &str) -> Option<&'a str> {
    head.headers
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))
        .map(|(_, value)| value.as_str())
}

fn accept(value: &str) -> Vec<(String, String)> {
    vec![("accept-encoding".into(), value.into())]
}

fn decode(coding: Option<&str>, body: &[u8]) -> Vec<u8> {
    use std::io::Read as _;
    let mut out = Vec::new();
    match coding {
        Some("gzip") => {
            flate2::read::GzDecoder::new(body)
                .read_to_end(&mut out)
                .unwrap();
        }
        Some("br") => {
            brotli_decompressor::Decompressor::new(body, 4096)
                .read_to_end(&mut out)
                .unwrap();
        }
        None => out.extend_from_slice(body),
        Some(other) => panic!("no decoder for {other}"),
    }
    out
}

#[tokio::test]
async fn text_goes_out_compressed_as_the_client_accepts() -> Result<()> {
    let dir = fixture();
    let script = (0..20_000)
        .map(|i| format!("let v{i} = {i};\n"))
        .collect::<Vec<_>>()
        .concat();
    std::fs::write(dir.path().join("app.js"), &script)?;
    std::fs::create_dir(dir.path().join("docs"))?;
    for i in 0..40 {
        std::fs::write(dir.path().join("docs").join(format!("note-{i}.txt")), "x")?;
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
        assert_eq!(head.status, 200);
        assert_eq!(header(&head, "content-encoding"), coding, "{accepted}");
        assert_eq!(header(&head, "vary"), Some("accept-encoding"));
        if coding.is_some() {
            assert_eq!(header(&head, "content-length"), None);
            assert!(body.len() * 4 < script.len(), "{} B", body.len());
        }
        assert_eq!(decode(coding, &body), script.as_bytes(), "{accepted}");
    }

    // The listing is built in memory: the other body path.
    let (head, body) = get_with(&connection, "/docs/", accept("gzip")).await?;
    assert_eq!(header(&head, "content-encoding"), Some("gzip"));
    let html = String::from_utf8(decode(Some("gzip"), &body))?;
    assert!(html.contains("note-39.txt"));

    // A range, a HEAD, and a type that is compressed already stay identity.
    let mut ranged = accept("br");
    ranged.push(("range".into(), "bytes=0-99".into()));
    let (head, body) = get_with(&connection, "/app.js", ranged).await?;
    assert_eq!(
        (head.status, header(&head, "content-encoding")),
        (206, None)
    );
    assert_eq!(body, script.as_bytes()[..100]);

    let (head, body) = request(&connection, "HEAD", "/app.js", accept("br")).await?;
    assert_eq!(header(&head, "content-encoding"), None);
    assert_eq!(
        header(&head, "content-length"),
        Some(script.len().to_string().as_str())
    );
    assert!(body.is_empty());

    let (head, body) = get_with(&connection, "/big.bin", accept("br")).await?;
    assert_eq!(header(&head, "content-encoding"), None);
    assert_eq!(body.len(), 300_000);

    connection.close(0u32.into(), b"done");
    provider.shutdown().await
}

#[tokio::test]
async fn a_client_on_webrtc_gets_files_in_parallel() -> Result<()> {
    let dir = fixture();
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
    let remote = Box::pin(signal::dial(
        &signalling,
        provider.endpoint().addr(),
        local,
        &handle,
        &IceConfig::host_only(),
    ))
    .await?;

    let data = Endpoint::builder(handle.transport().preset())
        .secret_key(key)
        .path_selector(handle.path_selector())
        .bind()
        .await?;
    let target = EndpointAddr::from_parts(remote, [TransportAddr::Custom(custom_addr(remote))]);
    let connection = data.connect(target, HTTP_ALPN).await?;
    assert_eq!(settled_label(&connection).await, "webrtc");

    let (home, big) = tokio::join!(get(&connection, "/"), get(&connection, "/big.bin"));
    let (head, body) = home?;
    assert_eq!(head.status, 200);
    assert_eq!(body, b"<h1>home</h1>");
    let (head, body) = big?;
    assert_eq!(head.status, 200);
    assert_eq!(body.len(), 300_000);

    connection.close(0u32.into(), b"done");
    provider.shutdown().await
}

/// Needs the internet: the provider publishes to pkarr, and the client finds
/// it from its endpoint id alone, with no relay and no address.
#[tokio::test]
#[ignore = "needs the internet"]
async fn a_client_finds_the_provider_by_id_alone() -> Result<()> {
    use agent_tunnel_proto::relay_ladder;
    use habilis_network_iroh_webrtc_transport::iroh::address_lookup::PkarrResolver;

    let dir = fixture();
    let provider = Provider::spawn(ProviderOpts {
        origin: Origin::Folder(Site::open(dir.path())?),
        changes: None,
        reach: Reach::Internet {
            relays: relay_ladder(),
        },
        ice: IceConfig::default(),
    })
    .await?;

    let client = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::custom(relay_ladder()))
        .address_lookup(PkarrResolver::n0_dns())
        .bind()
        .await?;
    let started = std::time::Instant::now();
    let connection = client
        .connect(EndpointAddr::new(provider.endpoint().id()), HTTP_ALPN)
        .await?;
    println!("found by id in {:?}", started.elapsed());

    let (head, body) = get(&connection, "/").await?;
    assert_eq!(head.status, 200);
    assert_eq!(body, b"<h1>home</h1>");

    connection.close(0u32.into(), b"done");
    provider.shutdown().await
}
