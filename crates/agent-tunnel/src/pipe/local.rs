use std::ffi::OsString;
use std::io;
use std::process::{ExitStatus, Stdio};

use agent_tunnel_proto::PipeMode;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::process::{Child, Command};

use super::PipeError;

/// The local end of a pipe: what goes to the peer, and where its bytes go.
pub struct Local {
    pub(super) input: Box<dyn AsyncRead + Send + Unpin>,
    pub(super) output: Box<dyn AsyncWrite + Send + Unpin>,
    pub(super) child: Option<Child>,
}

impl Local {
    /// Any reader and writer.
    pub fn new(
        input: impl AsyncRead + Send + Unpin + 'static,
        output: impl AsyncWrite + Send + Unpin + 'static,
    ) -> Self {
        Self {
            input: Box::new(input),
            output: Box::new(output),
            child: None,
        }
    }

    /// Start `command`, a program and its arguments, with no shell. Its stdout
    /// goes to the peer. In a two-way pipe, its stdin comes from there.
    ///
    /// # Errors
    /// The command does not start.
    pub fn command(command: &[OsString], mode: PipeMode) -> Result<Self, PipeError> {
        let name = command.first().map(|program| program.to_string_lossy());
        let name = name.unwrap_or_default().into_owned();
        let failed = |error| PipeError::Spawn {
            command: name.clone(),
            error,
        };
        let (program, args) = command
            .split_first()
            .ok_or_else(|| failed(io::ErrorKind::InvalidInput.into()))?;
        let mut process = Command::new(program);
        process.args(args).stdout(Stdio::piped()).kill_on_drop(true);
        process.stdin(match mode {
            PipeMode::OneWay => Stdio::null(),
            PipeMode::TwoWay => Stdio::piped(),
        });
        let mut child = process.spawn().map_err(failed)?;
        let input = child
            .stdout
            .take()
            .ok_or_else(|| failed(io::ErrorKind::BrokenPipe.into()))?;
        let output: Box<dyn AsyncWrite + Send + Unpin> = match child.stdin.take() {
            Some(stdin) => Box::new(stdin),
            None => Box::new(tokio::io::sink()),
        };
        Ok(Self {
            input: Box::new(input),
            output,
            child: Some(child),
        })
    }
}

impl std::fmt::Debug for Local {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("Local")
            .field("child", &self.child)
            .finish_non_exhaustive()
    }
}

/// The status of a command in 1 byte, as a shell gives it: 128 and the signal
/// for one that a signal ended.
pub(super) fn status_byte(status: ExitStatus) -> u8 {
    #[cfg(unix)]
    let signal = {
        use std::os::unix::process::ExitStatusExt as _;
        status.signal()
    };
    #[cfg(not(unix))]
    let signal: Option<i32> = None;
    let code = status
        .code()
        .or_else(|| signal.map(|signal| 128 + signal))
        .unwrap_or(1);
    // A status that does not fit is still a failure.
    u8::try_from(code).unwrap_or(1)
}
