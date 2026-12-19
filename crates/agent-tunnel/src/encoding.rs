//! Content codings: which responses to compress, and with what. The same
//! rules as `web/src/encoding.ts`; `fixtures/encoding-cases.json` is the spec
//! of both.

use agent_tunnel_proto::{Headers, RequestHead, ResponseHead};

/// A content coding that a response can be compressed with.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum Coding {
    /// Brotli, `br`.
    Br,
    /// gzip.
    Gzip,
}

impl Coding {
    /// The name of the coding in `accept-encoding` and `content-encoding`.
    #[must_use]
    pub fn name(self) -> &'static str {
        match self {
            Self::Br => "br",
            Self::Gzip => "gzip",
        }
    }
}

/// What the native provider can send, best first.
pub const OFFER: [Coding; 2] = [Coding::Br, Coding::Gzip];

/// Choose the coding of the response `head` to `request`, and set the
/// headers to match.
///
/// `vary` goes on every eligible response; `content-encoding`, and no
/// `content-length`, on a compressed one. The end of the stream ends a
/// compressed body.
pub fn apply(request: &RequestHead, head: &mut ResponseHead) -> Option<Coding> {
    let length = header(&head.headers, "content-length").and_then(|value| value.parse().ok());
    let content_type = header(&head.headers, "content-type").unwrap_or_default();
    if !eligible(&request.method, head.status, content_type, length) {
        return None;
    }
    head.headers.push(("vary".into(), "accept-encoding".into()));
    let coding = negotiate(header(&request.headers, "accept-encoding"), &OFFER)?;
    head.headers
        .retain(|(name, _)| !name.eq_ignore_ascii_case("content-length"));
    head.headers
        .push(("content-encoding".into(), coding.name().into()));
    Some(coding)
}

fn header<'a>(headers: &'a Headers, name: &str) -> Option<&'a str> {
    let (_, value) = headers
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))?;
    Some(value.as_str())
}

/// A smaller body gains less than the framing of a compressed one costs.
pub const MIN_LENGTH: u64 = 1024;

/// The coding from `offer` that `accept` (an Accept-Encoding value) weighs
/// highest, or `None` for no coding.
///
/// The earlier in `offer` wins a tie. No header means identity: a client
/// that sends nothing gets no compression.
#[must_use]
pub fn negotiate(accept: Option<&str>, offer: &[Coding]) -> Option<Coding> {
    let mut weights: Vec<(String, u16)> = Vec::new();
    for item in accept?.split(',') {
        let mut parts = item.split(';').map(|part| part.trim().to_ascii_lowercase());
        let name = parts.next().unwrap_or_default();
        if name.is_empty() {
            continue;
        }
        let mut weight = Some(1000);
        for param in parts {
            if let Some((key, value)) = param.split_once('=')
                && key.trim() == "q"
            {
                weight = qvalue(value.trim());
            }
        }
        if let Some(weight) = weight {
            let name = if name == "x-gzip" {
                "gzip".to_owned()
            } else {
                name
            };
            weights.push((name, weight));
        }
    }
    let weight_of = |name: &str| {
        let found = |wanted: &str| {
            weights
                .iter()
                .rev()
                .find(|(coding, _)| coding == wanted)
                .map(|(_, weight)| *weight)
        };
        found(name).or_else(|| found("*")).unwrap_or(0)
    };
    let mut best = None;
    let mut best_weight = 0;
    for &coding in offer {
        let weight = weight_of(coding.name());
        if weight > best_weight {
            (best, best_weight) = (Some(coding), weight);
        }
    }
    best
}

/// A q-value of RFC 9110 §12.4.2 in thousandths, or `None` if it is not one.
fn qvalue(text: &str) -> Option<u16> {
    let (whole, fraction) = text.split_once('.').unwrap_or((text, ""));
    if fraction.len() > 3 || !fraction.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let thousandths: u16 = format!("{fraction:0<3}").parse().ok()?;
    match whole {
        "0" => Some(thousandths),
        "1" if thousandths == 0 => Some(1000),
        _ => None,
    }
}

/// Compress only a full 200 body to a GET, of a type that is not compressed
/// already. `length` is `None` when the length is not known.
#[must_use]
pub fn eligible(method: &str, status: u16, content_type: &str, length: Option<u64>) -> bool {
    method == "GET"
        && status == 200
        && length.is_none_or(|length| length >= MIN_LENGTH)
        && compressible(content_type)
}

fn compressible(content_type: &str) -> bool {
    let essence = content_type
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    essence.starts_with("text/")
        || essence.ends_with("+json")
        || essence.ends_with("+xml")
        || matches!(
            essence.as_str(),
            "application/javascript" | "application/json" | "application/xml" | "application/wasm"
        )
}

#[cfg(test)]
mod tests {
    use anyhow::Result;
    use serde::Deserialize;

    use super::{Coding, eligible, negotiate};

    const TABLE: &str = include_str!("../../../fixtures/encoding-cases.json");

    /// The shared cases of `fixtures/encoding-cases.json`, which the browser
    /// provider runs too.
    #[derive(Deserialize)]
    struct Table {
        negotiate: Vec<Negotiate>,
        eligible: Vec<Eligible>,
    }

    #[derive(Debug, Deserialize)]
    struct Negotiate {
        accept: Option<String>,
        offer: Vec<Name>,
        expect: Option<Name>,
    }

    #[derive(Debug, Deserialize)]
    struct Eligible {
        method: String,
        status: u16,
        #[serde(rename = "type")]
        content_type: String,
        length: Option<u64>,
        expect: bool,
    }

    /// A coding by its name in the table.
    #[derive(Debug, Clone, Copy, Deserialize)]
    #[serde(rename_all = "lowercase")]
    enum Name {
        Br,
        Gzip,
    }

    impl From<Name> for Coding {
        fn from(name: Name) -> Self {
            match name {
                Name::Br => Self::Br,
                Name::Gzip => Self::Gzip,
            }
        }
    }

    #[test]
    fn negotiate_a_content_coding() -> Result<()> {
        let table: Table = serde_json::from_str(TABLE)?;
        for case in table.negotiate {
            let offer: Vec<Coding> = case.offer.iter().copied().map(Coding::from).collect();
            assert_eq!(
                negotiate(case.accept.as_deref(), &offer),
                case.expect.map(Coding::from),
                "{case:?}"
            );
        }
        Ok(())
    }

    #[test]
    fn only_a_large_200_of_a_compressible_type_is_eligible() -> Result<()> {
        let table: Table = serde_json::from_str(TABLE)?;
        for case in table.eligible {
            assert_eq!(
                eligible(&case.method, case.status, &case.content_type, case.length),
                case.expect,
                "{case:?}"
            );
        }
        Ok(())
    }
}
