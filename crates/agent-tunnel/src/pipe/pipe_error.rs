use std::io;

use agent_tunnel_proto::ProtoError;
use habilis_network_iroh_webrtc_transport::iroh::endpoint::{
    BindError, ConnectError, ConnectionError, ReadError, ReadExactError, WriteError,
};

use super::codes;

/// Why a pipe did not end well.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum PipeError {
    /// The endpoint did not bind a socket.
    #[error("cannot open a network socket: {0}")]
    Bind(#[from] BindError),
    /// No relay answered, so no other machine could take the pipe.
    #[error("no relay answers: check the network, or pass --relay")]
    NoRelay,
    /// The host did not answer the guest.
    #[error("no answer from the other side: is its command still running?")]
    NoAnswer,
    /// The guest could not dial the host.
    #[error("cannot connect to the other side: {0}")]
    Connect(#[from] ConnectError),
    /// The ticket or a message of the handshake is not valid.
    #[error(transparent)]
    Proto(#[from] ProtoError),
    /// The ticket does not open this pipe.
    #[error("the other side does not know this ticket")]
    WrongToken,
    /// Another guest came first.
    #[error("the pipe is taken: a ticket works once")]
    Taken,
    /// `recv` met `open`, or `join` met `send`.
    #[error("the directions differ: use recv with send, and join with open")]
    WrongMode,
    /// The peer was stopped before the end.
    #[error("the other side stopped the pipe before the end")]
    PeerStopped,
    /// The input or the output of the peer failed.
    #[error("the other side failed before the end")]
    PeerFailed,
    /// The connection ended without a word from the peer.
    #[error("the connection was lost: {0}")]
    Lost(ConnectionError),
    /// The local command failed.
    #[error("the command exited with status {0}")]
    CommandFailed(u8),
    /// The command of the peer failed: what came from it can be incomplete.
    #[error("the command of the other side exited with status {0}")]
    PeerCommandFailed(u8),
    /// The command did not start.
    #[error("cannot run {command}: {error}")]
    Spawn {
        /// The program.
        command: String,
        /// Why it did not start.
        error: io::Error,
    },
    /// Whoever read the output went away, as `head` does.
    #[error("nobody reads the output")]
    ReaderGone,
    /// The local side was told to stop.
    #[error("stopped")]
    Stopped,
    /// The local input or output failed.
    #[error("the local input or output failed: {0}")]
    Io(#[from] io::Error),
    /// The peer does not speak the protocol.
    #[error("the other side broke the protocol")]
    Protocol,
}

impl From<ConnectionError> for PipeError {
    fn from(error: ConnectionError) -> Self {
        match &error {
            ConnectionError::ApplicationClosed(close) if close.error_code == codes::STOPPED => {
                Self::PeerStopped
            }
            ConnectionError::ApplicationClosed(close) if close.error_code == codes::FAILED => {
                Self::PeerFailed
            }
            ConnectionError::VersionMismatch
            | ConnectionError::TransportError(_)
            | ConnectionError::ConnectionClosed(_)
            | ConnectionError::ApplicationClosed(_)
            | ConnectionError::Reset
            | ConnectionError::TimedOut
            | ConnectionError::LocallyClosed
            | ConnectionError::CidsExhausted => Self::Lost(error),
        }
    }
}

impl From<WriteError> for PipeError {
    fn from(error: WriteError) -> Self {
        match error {
            WriteError::ConnectionLost(error) => error.into(),
            WriteError::Stopped(_) | WriteError::ClosedStream | WriteError::ZeroRttRejected => {
                Self::Protocol
            }
        }
    }
}

impl From<ReadError> for PipeError {
    fn from(error: ReadError) -> Self {
        match error {
            ReadError::ConnectionLost(error) => error.into(),
            ReadError::Reset(_) | ReadError::ClosedStream | ReadError::ZeroRttRejected => {
                Self::Protocol
            }
        }
    }
}

impl From<ReadExactError> for PipeError {
    fn from(error: ReadExactError) -> Self {
        match error {
            ReadExactError::ReadError(error) => error.into(),
            ReadExactError::FinishedEarly(_) => Self::Protocol,
        }
    }
}
