//! `agent-tunnel pipe`: the arguments, the signals and the exit status of the
//! library's `pipe` module.
//!
//! stdout holds the ticket or the bytes, and stderr holds errors only.

use std::ffi::OsString;
use std::fs;
use std::future;
use std::io::{self, Write as _};
use std::path::{Path, PathBuf};
use std::time::Duration;

use agent_tunnel::pipe::{Local, PipeError, PipeHost, guest, pump};
use agent_tunnel::provider::Reach;
use agent_tunnel_proto::{PipeMode, PipeTicket, relay_ladder};
use anyhow::{Context as _, Result};
use clap::{Args, Subcommand};
use habilis_network_iroh_webrtc_transport::iroh::EndpointAddr;
use habilis_network_iroh_webrtc_transport::iroh_base::RelayUrl;
use tokio::sync::watch;

const EXIT_ERROR: u8 = 1;
const EXIT_PEER_STOPPED: u8 = 3;
const EXIT_TIMEOUT: u8 = 124;
/// As a shell reports a command that SIGPIPE ended.
const EXIT_READER_GONE: u8 = 141;

/// The 4 ends of a pipe.
#[derive(Debug, Subcommand)]
pub(crate) enum PipeCommand {
    /// Send stdin, or the output of a command, to 1 receiver. Prints the ticket.
    ///
    /// Prefer the command form: the receiver then learns if the command fails.
    /// Exits 0 only after the receiver wrote every byte.
    Send {
        #[command(flatten)]
        host: HostArgs,
        /// The command whose output to send. Default: send stdin.
        #[arg(last = true)]
        command: Vec<OsString>,
    },
    /// Receive what `pipe send` sends, on stdout.
    ///
    /// Bytes that came before a failure are on stdout already: use `pipefail`,
    /// and check the exit status before you use them.
    Recv {
        /// The ticket of `pipe send`, or `-` to read it from stdin.
        ticket: String,
    },
    /// Open a pipe in both directions, on stdin and stdout or on those of a
    /// command.
    ///
    /// Whoever has the ticket can drive the command: `-- sh` gives them a shell.
    Open {
        #[command(flatten)]
        host: HostArgs,
        /// The command to connect. It starts when the peer joins.
        #[arg(last = true, required_unless_present = "ticket_file")]
        command: Vec<OsString>,
    },
    /// Join the pipe of `pipe open`, on stdin and stdout or on those of a
    /// command.
    Join {
        /// The ticket of `pipe open`.
        ticket: String,
        /// The command to connect.
        #[arg(last = true)]
        command: Vec<OsString>,
    },
}

/// The options of the side that makes the ticket.
#[derive(Debug, Args)]
pub(crate) struct HostArgs {
    /// The relay to meet the peer on. Default: the relay ladder.
    #[arg(long)]
    relay: Option<RelayUrl>,
    /// Write the ticket to this new file, not to stdout. It is removed at the
    /// end.
    #[arg(long, value_name = "PATH")]
    ticket_file: Option<PathBuf>,
    /// Stop if nobody connects in this time: `30s`, `10m`, `2h`.
    #[arg(long, value_name = "DURATION", value_parser = duration)]
    timeout: Option<Duration>,
}

impl PipeCommand {
    /// Run the pipe to its end, and give the exit status.
    pub(crate) async fn run(self) -> u8 {
        let signal = signals();
        let result = match self {
            Self::Send { host, command } => {
                open(host, PipeMode::OneWay, &command, signal.clone()).await
            }
            Self::Open { host, command } => {
                open(host, PipeMode::TwoWay, &command, signal.clone()).await
            }
            Self::Recv { ticket } => join(ticket, PipeMode::OneWay, &[], signal.clone()).await,
            Self::Join { ticket, command } => {
                join(ticket, PipeMode::TwoWay, &command, signal.clone()).await
            }
        };
        match result {
            Ok(()) => 0,
            Err(error) => report(&error, *signal.borrow()),
        }
    }
}

/// Say what went wrong, and give the exit status for it.
fn report(error: &anyhow::Error, signal: Option<u8>) -> u8 {
    let status = match error.downcast_ref() {
        // Asked for, by a signal or by a reader such as `head`: no error.
        Some(PipeError::Stopped) => return signal.map_or(EXIT_ERROR, |signal| 128 + signal),
        Some(PipeError::ReaderGone) => return EXIT_READER_GONE,
        Some(PipeError::PeerStopped) => EXIT_PEER_STOPPED,
        _ if error.is::<TimedOut>() => EXIT_TIMEOUT,
        _ => EXIT_ERROR,
    };
    // A stderr that is closed leaves the exit status to say it.
    writeln!(io::stderr(), "error: {error:#}").ok();
    status
}

/// Nobody connected in the time of `--timeout`.
#[derive(Debug, thiserror::Error)]
#[error("nobody connected in time")]
struct TimedOut;

async fn open(
    args: HostArgs,
    mode: PipeMode,
    command: &[OsString],
    signal: watch::Receiver<Option<u8>>,
) -> Result<()> {
    let reach = Reach::Internet {
        relays: args.relay.map_or_else(relay_ladder, |url| vec![url]),
    };
    let host = tokio::select! {
        host = PipeHost::bind(reach, mode) => host?,
        () = stopped(signal.clone()) => return Err(PipeError::Stopped.into()),
    };
    let ticket = host.ticket()?.encode();
    // Held to the end: dropping it removes the file.
    let _file = if let Some(path) = &args.ticket_file {
        Some(TicketFile::write(path, &ticket)?)
    } else {
        writeln!(io::stdout(), "{ticket}").context("print the ticket")?;
        None
    };
    let waited = async {
        match args.timeout {
            Some(timeout) => tokio::time::sleep(timeout).await,
            None => future::pending().await,
        }
    };
    let link = tokio::select! {
        link = host.accept() => link?,
        () = stopped(signal.clone()) => {
            host.close().await;
            return Err(PipeError::Stopped.into());
        }
        () = waited => {
            host.close().await;
            return Err(TimedOut.into());
        }
    };
    let local = local(mode, command, true);
    Ok(pump::run(link, local, stopped(signal)).await?)
}

async fn join(
    ticket: String,
    mode: PipeMode,
    command: &[OsString],
    signal: watch::Receiver<Option<u8>>,
) -> Result<()> {
    let ticket = if ticket == "-" && mode == PipeMode::OneWay {
        use tokio::io::AsyncReadExt as _;

        let mut text = String::new();
        let mut stdin = tokio::io::stdin();
        tokio::select! {
            read = stdin.read_to_string(&mut text) => {
                read.context("read the ticket from stdin")?;
            }
            () = stopped(signal.clone()) => return Err(PipeError::Stopped.into()),
        }
        text
    } else {
        ticket
    };
    let ticket = PipeTicket::decode(&ticket)?;
    let reach = Reach::Internet {
        relays: vec![ticket.relay.clone()],
    };
    let host = EndpointAddr::new(ticket.id).with_relay_url(ticket.relay);
    let link = tokio::select! {
        link = guest::join(reach, host, ticket.token, mode) => link?,
        () = stopped(signal.clone()) => return Err(PipeError::Stopped.into()),
    };
    let local = local(mode, command, false);
    Ok(pump::run(link, local, stopped(signal)).await?)
}

/// The local end: a command, or stdin and stdout, with only the one that a
/// one-way pipe uses.
fn local(mode: PipeMode, command: &[OsString], host: bool) -> Result<Local, PipeError> {
    if !command.is_empty() {
        return Local::command(command, mode);
    }
    Ok(match (mode, host) {
        (PipeMode::TwoWay, _) => Local::new(tokio::io::stdin(), tokio::io::stdout()),
        (PipeMode::OneWay, true) => Local::new(tokio::io::stdin(), tokio::io::sink()),
        (PipeMode::OneWay, false) => Local::new(tokio::io::empty(), tokio::io::stdout()),
    })
}

/// A file with the ticket, for the life of the pipe.
struct TicketFile(PathBuf);

impl TicketFile {
    /// Write a new file that only this user can read. It appears whole: a
    /// reader that waits for it never sees a part.
    fn write(path: &Path, ticket: &str) -> Result<Self> {
        let mut draft = path.as_os_str().to_owned();
        draft.push(format!(".{}", std::process::id()));
        let draft = PathBuf::from(draft);
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt as _;
            options.mode(0o600);
        }
        let named = || format!("write the ticket to {}", path.display());
        let mut file = options.open(&draft).with_context(named)?;
        // Only now is the draft ours to remove.
        let draft = Self(draft);
        writeln!(file, "{ticket}").with_context(named)?;
        // Unlike a rename, a link fails if the file is there.
        fs::hard_link(&draft.0, path).with_context(named)?;
        Ok(Self(path.to_owned()))
    }
}

impl Drop for TicketFile {
    fn drop(&mut self) {
        fs::remove_file(&self.0).ok();
    }
}

/// The number of the first signal to stop, when one comes.
fn signals() -> watch::Receiver<Option<u8>> {
    let (sender, receiver) = watch::channel(None);
    tokio::spawn(async move {
        let signal = first_signal().await;
        sender.send_replace(Some(signal));
        // Kept: a dropped sender would read as a change.
        sender.closed().await;
    });
    receiver
}

#[cfg(unix)]
async fn first_signal() -> u8 {
    use tokio::signal::unix::{SignalKind, signal};

    let wait = |kind: SignalKind| async move {
        match signal(kind) {
            Ok(mut stream) => {
                stream.recv().await;
            }
            Err(_) => future::pending().await,
        }
    };
    tokio::select! {
        () = wait(SignalKind::hangup()) => 1,
        () = wait(SignalKind::interrupt()) => 2,
        () = wait(SignalKind::terminate()) => 15,
    }
}

#[cfg(not(unix))]
async fn first_signal() -> u8 {
    if tokio::signal::ctrl_c().await.is_err() {
        future::pending::<()>().await;
    }
    2
}

/// Completes when a signal came.
async fn stopped(mut signal: watch::Receiver<Option<u8>>) {
    if signal.wait_for(Option::is_some).await.is_err() {
        future::pending::<()>().await;
    }
}

/// `30s`, `10m` or `2h`; a bare number is seconds.
fn duration(text: &str) -> Result<Duration, String> {
    let (number, unit) = match text.char_indices().last() {
        Some((at, 's')) => (&text[..at], 1),
        Some((at, 'm')) => (&text[..at], 60),
        Some((at, 'h')) => (&text[..at], 60 * 60),
        _ => (text, 1),
    };
    let number: Option<u64> = number.parse().ok();
    let seconds = number.and_then(|number| number.checked_mul(unit));
    seconds
        .map(Duration::from_secs)
        .ok_or_else(|| "expected a time such as 30s, 10m or 2h".to_owned())
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::time::Duration;

    use anyhow::Result;

    use super::{TicketFile, duration};

    #[test]
    fn a_duration_has_a_unit_or_is_seconds() {
        for (text, seconds) in [("30s", 30), ("10m", 600), ("2h", 7200), ("5", 5)] {
            assert_eq!(
                duration(text),
                Ok(Duration::from_secs(seconds)),
                "the unit multiplies the number"
            );
        }
        for text in ["", "s", "1d", "-1s", "1.5h", "99999999999999999999h"] {
            assert!(
                duration(text).is_err(),
                "{text:?} must not become some other timeout"
            );
        }
    }

    #[test]
    fn a_ticket_file_lives_as_long_as_the_pipe() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("ticket");
        let file = TicketFile::write(&path, "pipe_x")?;
        assert_eq!(
            fs::read_to_string(&path)?,
            "pipe_x\n",
            "a script reads it with `cat`"
        );
        assert_eq!(fs::read_dir(dir.path())?.count(), 1, "no draft is left");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            let mode = fs::metadata(&path)?.permissions().mode() & 0o777;
            assert_eq!(mode, 0o600, "only this user reads the ticket");
        }
        assert!(
            TicketFile::write(&path, "pipe_y").is_err(),
            "a file that is there is not overwritten"
        );
        assert_eq!(
            fs::read_to_string(&path)?,
            "pipe_x\n",
            "and it is as before"
        );
        drop(file);
        assert!(!path.exists(), "the pipe is over: so is its ticket");
        Ok(())
    }

    #[test]
    fn a_draft_of_another_program_is_not_removed() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("ticket");
        let draft = dir.path().join(format!("ticket.{}", std::process::id()));
        fs::write(&draft, "theirs")?;
        assert!(
            TicketFile::write(&path, "pipe_x").is_err(),
            "the name of the draft is taken"
        );
        assert_eq!(fs::read_to_string(&draft)?, "theirs", "and it is as before");
        Ok(())
    }
}
