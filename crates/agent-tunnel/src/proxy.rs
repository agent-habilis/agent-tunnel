//! A local HTTP server as the origin: each tunnel exchange becomes 1 HTTP/1.1
//! request to it.

use std::fmt;
use std::io;
use std::str::FromStr;

use agent_tunnel_proto::{Headers, RequestHead, ResponseHead};
use anyhow::{Context as _, Result};
use bytes::Bytes;
use futures_util::StreamExt as _;
use http_body_util::{BodyDataStream, Full};
use hyper::header::{HeaderName, HeaderValue};
use hyper::{Method, Request, Uri};
use hyper_util::client::legacy::Client;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::rt::TokioExecutor;
use tokio::io::AsyncReadExt as _;
use tokio_util::io::StreamReader;

use crate::encoding::{self, Coding};

/// Where a local server listens: `[host:]port`, as in `docker run -p`. The
/// host defaults to `localhost`, which reaches a server on `127.0.0.1` and
/// one on `::1` both.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    pub host: String,
    pub port: u16,
}

impl FromStr for Target {
    type Err = String;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let (host, port) = match text.rsplit_once(':') {
            Some((host, port)) => (host, port),
            None => ("localhost", text),
        };
        let host = host
            .strip_prefix('[')
            .and_then(|host| host.strip_suffix(']'))
            .unwrap_or(host);
        if host.is_empty() || host.contains(':') && !text.starts_with('[') {
            return Err(format!(
                "`{text}` is not [host:]port (an IPv6 host goes in brackets: [::1]:3000)"
            ));
        }
        let port = port
            .parse::<u16>()
            .ok()
            .filter(|&port| port != 0)
            .ok_or_else(|| format!("`{port}` is not a port from 1 to 65535"))?;
        Ok(Self {
            host: host.to_owned(),
            port,
        })
    }
}

impl fmt::Display for Target {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.host.contains(':') {
            write!(formatter, "[{}]:{}", self.host, self.port)
        } else {
            write!(formatter, "{}:{}", self.host, self.port)
        }
    }
}

/// The largest request body. The browser holds the whole body before it
/// sends it, so the provider does too, and sends it with its length: some
/// local servers refuse a chunked request.
pub const MAX_REQUEST_BODY: u64 = 256 * 1024 * 1024;

/// The local server, and a pool of connections to it.
#[derive(Debug, Clone)]
pub struct Upstream {
    target: Target,
    client: Client<HttpConnector, Full<Bytes>>,
}

/// The response to send down the tunnel.
pub struct Reply {
    pub head: ResponseHead,
    pub body: ReplyBody,
}

pub enum ReplyBody {
    /// A body that the provider makes, such as a 502 page.
    Fixed(Vec<u8>),
    /// The server's body, to send in `coding`.
    Stream {
        reader: Box<dyn tokio::io::AsyncBufRead + Send + Unpin>,
        coding: Option<Coding>,
    },
}

impl fmt::Debug for ReplyBody {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Fixed(bytes) => formatter.debug_tuple("Fixed").field(&bytes.len()).finish(),
            Self::Stream { coding, .. } => formatter
                .debug_struct("Stream")
                .field("coding", coding)
                .finish_non_exhaustive(),
        }
    }
}

impl fmt::Debug for Reply {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("Reply")
            .field("head", &self.head)
            .finish_non_exhaustive()
    }
}

/// Headers of 1 hop, not of the message: RFC 9110 §7.6.1. `host` is set
/// from the target, and `accept-encoding` is the tunnel's own (see
/// `agent-tunnel-wasm`): the provider passes the server's coding through.
const HOP_HEADERS: [&str; 9] = [
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "proxy-connection",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
];

fn is_hop_header(name: &str) -> bool {
    HOP_HEADERS.iter().any(|hop| name.eq_ignore_ascii_case(hop))
}

impl Upstream {
    #[must_use]
    pub fn new(target: Target) -> Self {
        let client = Client::builder(TokioExecutor::new()).build_http();
        Self { target, client }
    }

    #[must_use]
    pub fn target(&self) -> &Target {
        &self.target
    }

    /// The origin that the local server sees itself at: `http://localhost:3000`.
    fn origin(&self) -> String {
        format!("http://{}", self.target)
    }

    /// Send `request` to the local server, with the rest of `body` as the
    /// request body.
    pub async fn answer(
        &self,
        request: &RequestHead,
        body: impl tokio::io::AsyncRead + Unpin,
    ) -> Reply {
        let mut bytes = Vec::new();
        let read = body
            .take(MAX_REQUEST_BODY + 1)
            .read_to_end(&mut bytes)
            .await;
        if read.is_err() {
            return fixed(400, "agent-tunnel: the request body is cut off.\n");
        }
        if bytes.len() as u64 > MAX_REQUEST_BODY {
            return fixed(413, "agent-tunnel: the request body is too large.\n");
        }
        // A viewer that lost the body, as Safari does for a posted form, still sends its length.
        // The local server would wait for the missing bytes.
        if header(&request.headers, "content-length")
            .and_then(|length| length.trim().parse::<u64>().ok())
            .is_some_and(|length| length != bytes.len() as u64)
        {
            return fixed(
                400,
                "agent-tunnel: the request body does not match its content-length.\n",
            );
        }
        match self.forward(request, bytes).await {
            Ok(reply) => reply,
            Err(error) => {
                tracing::debug!(%error, "the local server did not answer");
                let text = format!(
                    "agent-tunnel: nothing answers on {}.\n\nStart the server, then reload.\n",
                    self.target
                );
                fixed(502, &text)
            }
        }
    }

    async fn forward(&self, request: &RequestHead, body: Vec<u8>) -> Result<Reply> {
        let method = Method::from_bytes(request.method.as_bytes()).context("read the method")?;
        let uri: Uri = format!("{}{}", self.origin(), request.path)
            .parse()
            .context("read the path")?;
        let body = Full::new(Bytes::from(body));
        let mut outgoing = Request::builder().method(method).uri(uri);
        for (name, value) in self.request_headers(&request.headers) {
            outgoing = outgoing.header(name, value);
        }
        let outgoing = outgoing.body(body).context("build the request")?;

        let response = self
            .client
            .request(outgoing)
            .await
            .context("send the request")?;
        let status = response.status().as_u16();
        let headers = self.response_headers(response.headers());
        let mut head = ResponseHead { status, headers };

        // The line is here, at the source: a viewer that stops a body must not log it.
        let target = self.target.clone();
        let stream = BodyDataStream::new(response.into_body()).map(move |chunk| {
            chunk.map_err(|error| {
                println!("! {target} cut its answer: {error}");
                io::Error::other(error)
            })
        });
        let reader = StreamReader::new(stream);

        // A coded body passes through: the viewer decodes br and gzip. An
        // event stream must flow at once, and an encoder holds bytes back.
        let coded = header(&head.headers, "content-encoding").is_some();
        let event_stream = header(&head.headers, "content-type")
            .is_some_and(|value| value.starts_with("text/event-stream"));
        let coding = if coded || event_stream {
            None
        } else {
            encoding::apply(request, &mut head)
        };
        Ok(Reply {
            head,
            body: ReplyBody::Stream {
                reader: Box::new(reader),
                coding,
            },
        })
    }

    /// The viewer's headers, as the local server would get them from a
    /// browser on its own origin.
    fn request_headers(&self, headers: &Headers) -> Vec<(HeaderName, HeaderValue)> {
        let origin = self.origin();
        headers
            .iter()
            .filter(|(name, _)| !is_hop_header(name) && !name.eq_ignore_ascii_case("host"))
            // The tunnel's own, for the sharer's dashboard: not the page's.
            .filter(|(name, _)| !name.eq_ignore_ascii_case(agent_tunnel_proto::VIEWER_HEADER))
            // The page's URL on the web app means nothing to the server.
            .filter(|(name, _)| !name.eq_ignore_ascii_case("referer"))
            .filter_map(|(name, value)| {
                let value = if name.eq_ignore_ascii_case("origin") {
                    origin.as_str()
                } else {
                    value.as_str()
                };
                Some((
                    HeaderName::from_bytes(name.as_bytes()).ok()?,
                    HeaderValue::from_str(value).ok()?,
                ))
            })
            .collect()
    }

    fn response_headers(&self, headers: &hyper::HeaderMap) -> Headers {
        headers
            .iter()
            .filter(|(name, _)| !is_hop_header(name.as_str()))
            .filter_map(|(name, value)| {
                let value = value.to_str().ok()?;
                let value = if name == hyper::header::LOCATION {
                    self.local_location(value)
                } else {
                    value.to_owned()
                };
                Some((name.as_str().to_owned(), value))
            })
            .collect()
    }

    /// `http://localhost:3000/login?next=/` → `/login?next=/`. A server
    /// names itself in an absolute redirect, and the viewer cannot reach that
    /// URL. Any other location stays as it is.
    #[must_use]
    pub fn local_location(&self, location: &str) -> String {
        let Ok(uri) = location.parse::<Uri>() else {
            return location.to_owned();
        };
        let (Some(scheme), Some(authority)) = (uri.scheme_str(), uri.authority()) else {
            return location.to_owned();
        };
        let port = authority.port_u16().or(match scheme {
            "http" => Some(80),
            "https" => Some(443),
            _ => None,
        });
        let host = authority
            .host()
            .trim_start_matches('[')
            .trim_end_matches(']');
        let local = host.eq_ignore_ascii_case(&self.target.host)
            || matches!(host, "localhost" | "127.0.0.1" | "::1" | "0.0.0.0");
        if !local || port != Some(self.target.port) {
            return location.to_owned();
        }
        uri.path_and_query()
            .map_or_else(|| "/".to_owned(), |path| path.as_str().to_owned())
    }
}

/// A short text answer that the provider makes itself.
fn fixed(status: u16, text: &str) -> Reply {
    Reply {
        head: ResponseHead {
            status,
            headers: vec![
                ("content-type".into(), "text/plain; charset=utf-8".into()),
                ("content-length".into(), text.len().to_string()),
                ("cache-control".into(), "no-store".into()),
            ],
        },
        body: ReplyBody::Fixed(text.as_bytes().to_vec()),
    }
}

fn header<'a>(headers: &'a Headers, name: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))
        .map(|(_, value)| value.as_str())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target(text: &str) -> Result<Target, String> {
        text.parse()
    }

    #[test]
    fn a_port_alone_means_localhost() {
        assert_eq!(
            target("3000"),
            Ok(Target {
                host: "localhost".into(),
                port: 3000
            })
        );
    }

    #[test]
    fn a_host_and_a_port_as_in_docker() {
        assert_eq!(target("0.0.0.0:8080").unwrap().host, "0.0.0.0");
        assert_eq!(target("box.lan:80").unwrap().host, "box.lan");
        let v6 = target("[::1]:3000").unwrap();
        assert_eq!((v6.host.as_str(), v6.port), ("::1", 3000));
        assert_eq!(v6.to_string(), "[::1]:3000");
    }

    #[test]
    fn a_bad_target_is_refused() {
        for bad in ["", "0", "70000", "web", ":3000", "::1:3000", "host:"] {
            assert!(target(bad).is_err(), "{bad} should be refused");
        }
    }

    #[test]
    fn the_viewer_header_is_the_tunnel_s_not_the_server_s() {
        let upstream = Upstream::new(target("3000").unwrap());
        let headers: Headers = vec![
            ("accept".into(), "text/html".into()),
            (
                agent_tunnel_proto::VIEWER_HEADER.into(),
                "Safari · iPad".into(),
            ),
        ];
        let names: Vec<String> = upstream
            .request_headers(&headers)
            .iter()
            .map(|(name, _)| name.to_string())
            .collect();
        assert_eq!(names, ["accept"]);
    }

    #[test]
    fn a_redirect_to_the_server_itself_becomes_a_path() {
        let upstream = Upstream::new(target("3000").unwrap());
        for location in [
            "http://localhost:3000/login?next=/",
            "http://127.0.0.1:3000/login?next=/",
            "http://[::1]:3000/login?next=/",
        ] {
            assert_eq!(upstream.local_location(location), "/login?next=/");
        }
        assert_eq!(upstream.local_location("http://localhost:3000"), "/");
    }

    #[test]
    fn any_other_redirect_stays() {
        let upstream = Upstream::new(target("3000").unwrap());
        for location in [
            "/login",
            "login",
            "https://example.com/",
            "http://localhost:4000/",
            "http://box.lan:3000/",
        ] {
            assert_eq!(upstream.local_location(location), location);
        }
    }

    #[test]
    fn the_viewer_headers_go_out_as_from_the_server_origin() {
        let upstream = Upstream::new(target("3000").unwrap());
        let headers = upstream.request_headers(&vec![
            ("Host".into(), "agent-tunnel.net".into()),
            ("Origin".into(), "https://agent-tunnel.net".into()),
            (
                "Referer".into(),
                "https://agent-tunnel.net/app/_site/x/y/".into(),
            ),
            ("Connection".into(), "keep-alive".into()),
            ("Accept".into(), "text/html".into()),
        ]);
        let names: Vec<(&str, &str)> = headers
            .iter()
            .map(|(name, value)| (name.as_str(), value.to_str().unwrap()))
            .collect();
        assert_eq!(
            names,
            [("origin", "http://localhost:3000"), ("accept", "text/html")]
        );
    }
}
