//! Where a local server listens: the `[host:]port` of `agent-tunnel port`.

use std::fmt;
use std::str::FromStr;

/// Where a local server listens: `[host:]port`, as in `docker run -p`. The
/// host defaults to `localhost`, which reaches a server on `127.0.0.1` and
/// one on `::1` both.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct Target {
    /// A host name or an IP address, without brackets for IPv6.
    pub host: String,
    /// The TCP port.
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
        let number: Option<u16> = port.parse().ok();
        let port = number
            .filter(|&number| number != 0)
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

#[cfg(test)]
mod tests {
    use anyhow::Result;

    use super::Target;

    fn target(text: &str) -> Result<Target> {
        text.parse().map_err(anyhow::Error::msg)
    }

    #[test]
    fn a_port_alone_means_localhost() -> Result<()> {
        assert_eq!(
            target("3000")?,
            Target {
                host: "localhost".into(),
                port: 3000
            },
            "a bare port is a port on localhost, as in docker run -p"
        );
        Ok(())
    }

    #[test]
    fn a_host_and_a_port_as_in_docker() -> Result<()> {
        assert_eq!(target("0.0.0.0:8080")?.host, "0.0.0.0", "an IPv4 host");
        assert_eq!(target("box.lan:80")?.host, "box.lan", "a LAN name");
        let v6 = target("[::1]:3000")?;
        assert_eq!(
            (v6.host.as_str(), v6.port),
            ("::1", 3000),
            "an IPv6 host loses its brackets"
        );
        assert_eq!(
            v6.to_string(),
            "[::1]:3000",
            "an IPv6 host gets its brackets back when printed"
        );
        Ok(())
    }

    #[test]
    fn a_bad_target_is_refused() {
        for bad in ["", "0", "70000", "web", ":3000", "::1:3000", "host:"] {
            assert!(
                target(bad).is_err(),
                "`{bad}` parsed, yet it names no valid port or host"
            );
        }
    }
}
