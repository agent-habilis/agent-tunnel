//! A local HTTP server as the origin: each tunnel exchange becomes 1 HTTP/1.1
//! request to it.

use std::fmt;
use std::io;

use agent_tunnel_proto::{Headers, RequestHead, ResponseHead};
use anyhow::{Context as _, Result};
use bytes::Bytes;
use http_body_util::{BodyDataStream, Full};
use hyper::header::{HeaderName, HeaderValue};
use hyper::http::uri::{Authority, PathAndQuery};
use hyper::{Method, Request, Uri};
use hyper_util::client::legacy::Client;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::rt::TokioExecutor;
use tokio_util::io::StreamReader;

use crate::coding::Coding;
use crate::encoding;
use crate::target::Target;

/// The largest request body. The browser holds the whole body before it
/// sends it, so the provider does too, and sends it with its length: some
/// local servers refuse a chunked request.
pub const MAX_REQUEST_BODY: u64 = 256 * 1024 * 1024;

/// A pair of a header name and value, as the wire carries it.
fn pair(name: &str, value: &str) -> (String, String) {
    (name.to_owned(), value.to_owned())
}

/// The local server, and a pool of connections to it.
#[derive(Debug, Clone)]
pub struct Upstream {
    target: Target,
    client: Client<HttpConnector, Full<Bytes>>,
}

/// The response to send down the tunnel.
#[non_exhaustive]
pub struct Reply {
    /// The status and the headers.
    pub head: ResponseHead,
    /// The bytes that follow the head.
    pub body: ReplyBody,
}

/// What follows the head of a [`Reply`]: a short body made here, or the
/// server's stream.
#[non_exhaustive]
pub enum ReplyBody {
    /// A body that the provider makes, such as a 502 page.
    Fixed(Vec<u8>),
    /// The server's body, to send in `coding`.
    Stream {
        /// The body as the server sends it.
        reader: Box<dyn tokio::io::AsyncBufRead + Send + Unpin>,
        /// The coding to compress it with on the way out, or `None` to send
        /// it as it is.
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
    /// A client of the server at `target`.
    #[must_use]
    pub fn new(target: Target) -> Self {
        let client = Client::builder(TokioExecutor::new()).build_http();
        Self { target, client }
    }

    /// Where the server listens.
    #[must_use]
    pub fn target(&self) -> &Target {
        &self.target
    }

    /// The origin that the local server sees itself at: `http://localhost:3000`.
    fn origin(&self) -> String {
        format!("http://{}", self.target)
    }

    /// The URL of `path` on the local server. The path comes from the
    /// viewer, so it must be origin-form: `@evil.com/x` would make the
    /// target its userinfo, so the request went to evil.com.
    fn uri(&self, path: &str) -> Result<Uri> {
        if !path.starts_with('/') || path.starts_with("//") {
            anyhow::bail!("a request path starts with 1 slash: {path}");
        }
        let uri: Uri = format!("{}{path}", self.origin())
            .parse()
            .context("read the path")?;
        let authority = uri.authority().map(Authority::as_str);
        if authority != Some(self.target.to_string().as_str()) {
            anyhow::bail!("the path {path} leaves {}", self.target);
        }
        Ok(uri)
    }

    /// Send `request` to the local server, with the rest of `body` as the
    /// request body.
    pub async fn answer(
        &self,
        request: &RequestHead,
        body: impl tokio::io::AsyncRead + Unpin,
    ) -> Reply {
        use tokio::io::AsyncReadExt as _;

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
        let declared: Option<u64> = header(&request.headers, "content-length")
            .and_then(|length| length.trim().parse().ok());
        if declared.is_some_and(|length| length != bytes.len() as u64) {
            return fixed(
                400,
                "agent-tunnel: the request body does not match its content-length.\n",
            );
        }
        let uri = match self.uri(&request.path) {
            Ok(uri) => uri,
            Err(error) => return fixed(400, &format!("agent-tunnel: {error}.\n")),
        };
        match self.forward(request, uri, bytes).await {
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

    async fn forward(&self, request: &RequestHead, uri: Uri, body: Vec<u8>) -> Result<Reply> {
        use futures_util::StreamExt as _;

        let method = Method::from_bytes(request.method.as_bytes()).context("read the method")?;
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
            .filter(|(name, _)| forwarded(name))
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
        let parsed: Result<Uri, _> = location.parse();
        let Ok(uri) = parsed else {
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
        let path = uri.path_and_query().map_or("/", PathAndQuery::as_str);
        path.to_owned()
    }
}

/// Whether a viewer's header goes on to the local server.
fn forwarded(name: &str) -> bool {
    let own = is_hop_header(name) || name.eq_ignore_ascii_case("host");
    // The tunnel's own, for the sharer's dashboard: not the page's.
    let viewer = name.eq_ignore_ascii_case(agent_tunnel_proto::VIEWER_HEADER);
    // The page's URL on the web app means nothing to the server.
    let referer = name.eq_ignore_ascii_case("referer");
    !(own || viewer || referer)
}

/// An upstream is the server at a target, with a pool of its own.
/// A short text answer that the provider makes itself.
fn fixed(status: u16, text: &str) -> Reply {
    let length = text.len().to_string();
    Reply {
        head: ResponseHead {
            status,
            headers: vec![
                pair("content-type", "text/plain; charset=utf-8"),
                pair("content-length", &length),
                pair("cache-control", "no-store"),
            ],
        },
        body: ReplyBody::Fixed(text.as_bytes().to_vec()),
    }
}

fn header<'a>(headers: &'a Headers, name: &str) -> Option<&'a str> {
    let (_, value) = headers
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))?;
    Some(value.as_str())
}

#[cfg(test)]
mod tests {
    use agent_tunnel_proto::{Headers, VIEWER_HEADER};
    use anyhow::Result;

    use super::{Upstream, pair};
    use crate::target::Target;

    fn target(text: &str) -> Result<Target> {
        text.parse().map_err(anyhow::Error::msg)
    }

    #[test]
    fn a_path_cannot_send_the_request_to_another_host() -> Result<()> {
        let upstream = Upstream::new(target("3000")?);
        for path in ["@evil.com/x", "//evil.com/x", "evil.com", ".evil.com/x", ""] {
            assert!(
                upstream.uri(path).is_err(),
                "{path:?} would reach past localhost:3000"
            );
        }
        let uri = upstream.uri("/@evil.com/x?y=1")?;
        assert_eq!(
            uri.host(),
            Some("localhost"),
            "an @ inside the path is only a path"
        );
        Ok(())
    }

    #[test]
    fn the_viewer_header_is_the_tunnel_s_not_the_server_s() -> Result<()> {
        let upstream = Upstream::new(target("3000")?);
        let headers: Headers = vec![
            pair("accept", "text/html"),
            pair(VIEWER_HEADER, "Safari · iPad"),
        ];
        let sent = upstream.request_headers(&headers);
        let names: Vec<String> = sent.iter().map(|(name, _)| name.to_string()).collect();
        assert_eq!(names, ["accept"], "the viewer header stays in the tunnel");
        Ok(())
    }

    #[test]
    fn a_redirect_to_the_server_itself_becomes_a_path() -> Result<()> {
        let upstream = Upstream::new(target("3000")?);
        for location in [
            "http://localhost:3000/login?next=/",
            "http://127.0.0.1:3000/login?next=/",
            "http://[::1]:3000/login?next=/",
        ] {
            assert_eq!(
                upstream.local_location(location),
                "/login?next=/",
                "{location} names the server itself"
            );
        }
        assert_eq!(
            upstream.local_location("http://localhost:3000"),
            "/",
            "a location with no path is the root"
        );
        Ok(())
    }

    #[test]
    fn any_other_redirect_stays() -> Result<()> {
        let upstream = Upstream::new(target("3000")?);
        for location in [
            "/login",
            "login",
            "https://example.com/",
            "http://localhost:4000/",
            "http://box.lan:3000/",
        ] {
            assert_eq!(
                upstream.local_location(location),
                location,
                "{location} is relative, or names another server"
            );
        }
        Ok(())
    }

    #[test]
    fn the_viewer_headers_go_out_as_from_the_server_origin() -> Result<()> {
        let upstream = Upstream::new(target("3000")?);
        let viewer: Headers = vec![
            pair("Host", "agent-tunnel.net"),
            pair("Origin", "https://agent-tunnel.net"),
            pair("Referer", "https://agent-tunnel.net/share/_site/x/y/"),
            pair("Connection", "keep-alive"),
            pair("Accept", "text/html"),
        ];
        let headers = upstream.request_headers(&viewer);
        let mut names = Vec::new();
        for (name, value) in &headers {
            names.push((name.as_str(), value.to_str()?));
        }
        assert_eq!(
            names,
            [("origin", "http://localhost:3000"), ("accept", "text/html")],
            "host, referer and hop headers stay behind; origin is the server's own"
        );
        Ok(())
    }
}
