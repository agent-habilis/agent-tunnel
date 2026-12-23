//! Moves the bytes of a pipe, and settles how it ended.

use std::future::{self, Future};
use std::io;
use std::pin::pin;
use std::time::Duration;

use habilis_network_iroh_webrtc_transport::iroh::endpoint::{
    Connection, ConnectionError, ReadError, RecvStream, SendStream, StoppedError, WriteError,
};
use tokio::io::{AsyncRead, AsyncReadExt as _, AsyncWrite, AsyncWriteExt as _};
use tokio::process::Child;
use tokio::sync::{Notify, oneshot};
use tokio::time;

use super::{Link, Local, PipeError, codes, endpoint, local as local_end};

const CHUNK: usize = 64 * 1024;

/// How long a command has to end by itself after its stdin closes, and how long
/// the last bytes of a peer that is gone have to be written.
const GRACE: Duration = Duration::from_secs(2);

type Input = Box<dyn AsyncRead + Send + Unpin>;
type Output = Box<dyn AsyncWrite + Send + Unpin>;

/// Run the pipe to its end, or until `stop` completes.
///
/// `local` can be the failure to make one: the peer is told that this side
/// failed.
///
/// `Ok` means that each side wrote every byte that it received, and that no
/// command failed.
///
/// # Errors
/// The pipe ended in any other way.
pub async fn run(
    link: Link,
    local: Result<Local, PipeError>,
    stop: impl Future<Output = ()>,
) -> Result<(), PipeError> {
    let Link {
        endpoint,
        connection,
        send,
        recv,
    } = link;
    let Local {
        input,
        output,
        mut child,
    } = match local {
        Ok(local) => local,
        Err(error) => {
            connection.close(codes::FAILED, b"");
            endpoint::close(&endpoint).await;
            return Err(error);
        }
    };
    let result = {
        let exchange = exchange(&connection, (send, recv), (input, output), child.as_mut());
        tokio::select! {
            result = exchange => result,
            () = stop => Err(PipeError::Stopped),
        }
    };
    let code = match &result {
        Ok(()) | Err(PipeError::PeerCommandFailed(_)) => 0u32.into(),
        Err(PipeError::CommandFailed(status)) => u32::from(*status).into(),
        Err(PipeError::Stopped | PipeError::ReaderGone) => codes::STOPPED,
        Err(_) => codes::FAILED,
    };
    connection.close(code, b"");
    endpoint::close(&endpoint).await;
    if let Some(child) = &mut child {
        reap(child).await;
    }
    result
}

/// The exchange dropped the stdin and the stdout of the command, so most end
/// by themselves.
async fn reap(child: &mut Child) {
    if time::timeout(GRACE, child.wait()).await.is_err()
        && let Err(error) = child.kill().await
    {
        tracing::debug!(%error, "the command did not end");
    }
}

async fn exchange(
    connection: &Connection,
    streams: (SendStream, RecvStream),
    local: (Input, Output),
    child: Option<&mut Child>,
) -> Result<(), PipeError> {
    let status = tokio::select! {
        status = transfer(streams, local, child) => status?,
        // No peer closes before it has our verdict, unless it gave up.
        error = gone(connection) => return Err(error.into()),
    };
    let theirs = verdicts(connection, status).await?;
    if status != 0 {
        return Err(PipeError::CommandFailed(status));
    }
    if theirs != 0 {
        return Err(PipeError::PeerCommandFailed(theirs));
    }
    Ok(())
}

/// Completes some time after the connection ends: what came before is still
/// written, and an error that says more comes first.
async fn gone(connection: &Connection) -> ConnectionError {
    let error = connection.closed().await;
    time::sleep(GRACE).await;
    error
}

/// Move the bytes of both directions, and give the verdict on the local command.
async fn transfer(
    (send, recv): (SendStream, RecvStream),
    (input, output): (Input, Output),
    mut child: Option<&mut Child>,
) -> Result<u8, PipeError> {
    let has_child = child.is_some();
    let (exited, has_exited) = oneshot::channel::<()>();
    let mut exited = Some(exited);
    let unwanted = Notify::new();
    let looked = Notify::new();
    let mut bytes = pin!(async {
        tokio::try_join!(
            async {
                let mut input = input;
                if !outgoing(send, &mut input).await? {
                    // The input stays open until the loop looked at the command:
                    // one that ended by then did not end because of it.
                    unwanted.notify_one();
                    looked.notified().await;
                }
                Ok(())
            },
            incoming(recv, output, has_child, has_exited)
        )
    });

    let mut status = None;
    // The peer wanted no more: a command that a closed pipe ends does not fail,
    // and one that goes on works for nobody.
    let mut excused = false;
    loop {
        tokio::select! {
            moved = &mut bytes => {
                moved?;
                break;
            }
            () = unwanted.notified() => {
                if status.is_none() && let Some(child) = &mut child {
                    status = child.try_wait()?.map(local_end::status_byte);
                }
                excused = true;
                looked.notify_one();
            }
            ended = ended(&mut child), if status.is_none() => {
                status = Some(if excused { 0 } else { ended? });
            }
        }
        if has_child
            && status.is_some()
            && let Some(exited) = exited.take()
        {
            // The receiver is gone if the peer ended its direction.
            let _: Result<(), ()> = exited.send(());
        }
    }
    match status {
        Some(status) => Ok(status),
        None if excused => Ok(0),
        None => Ok(ended(&mut child).await?),
    }
}

/// The status of the command, once it ends. With no command, 0 at once.
async fn ended(child: &mut Option<&mut Child>) -> io::Result<u8> {
    match child {
        Some(child) => child.wait().await.map(local_end::status_byte),
        None => Ok(0),
    }
}

/// The local input to the peer. False if the peer wanted no more of it.
async fn outgoing(mut send: SendStream, input: &mut Input) -> Result<bool, PipeError> {
    let mut stopped = pin!(send.stopped());
    let mut chunk = vec![0; CHUNK];
    loop {
        let read = tokio::select! {
            read = input.read(&mut chunk) => read?,
            unread = &mut stopped => return match unread {
                Ok(_) => Ok(false),
                Err(StoppedError::ConnectionLost(error)) => unwanted(error),
                Err(_) => Err(PipeError::Protocol),
            },
        };
        if read == 0 {
            // The peer can stop the stream just before.
            return Ok(send.finish().is_ok());
        }
        match send.write_all(&chunk[..read]).await {
            Ok(()) => {}
            Err(WriteError::Stopped(_)) => return Ok(false),
            Err(WriteError::ConnectionLost(error)) => return unwanted(error),
            Err(error) => return Err(error.into()),
        }
    }
}

/// A peer that closed with its verdict had no use for the rest.
fn unwanted(error: ConnectionError) -> Result<bool, PipeError> {
    match closing_verdict(&error) {
        Some(_) => Ok(false),
        None => Err(error.into()),
    }
}

/// The bytes of the peer to the local output, each read flushed at once: a
/// line of a chat must not wait for more.
async fn incoming(
    mut recv: RecvStream,
    mut output: Output,
    has_child: bool,
    has_exited: oneshot::Receiver<()>,
) -> Result<(), PipeError> {
    let mut exited = pin!(async {
        if has_exited.await.is_err() {
            future::pending::<()>().await;
        }
    });
    loop {
        let read: Result<_, ReadError> = tokio::select! {
            read = recv.read_chunk(CHUNK) => read,
            () = &mut exited => {
                recv.stop(codes::NOT_WANTED).ok();
                return Ok(());
            }
        };
        let Some(chunk) = read? else { break };
        let written = async {
            output.write_all(&chunk).await?;
            output.flush().await
        };
        match written.await {
            Ok(()) => {}
            // A command can stop to read, and go on.
            Err(error) if has_child && error.kind() == io::ErrorKind::BrokenPipe => {
                recv.stop(codes::NOT_WANTED).ok();
                return Ok(());
            }
            Err(error) => return Err(local_write(error)),
        }
    }
    match output.shutdown().await {
        Err(error) if !has_child => Err(local_write(error)),
        // Dropping the output here closes the stdin of a command.
        Ok(()) | Err(_) => Ok(()),
    }
}

fn local_write(error: io::Error) -> PipeError {
    if error.kind() == io::ErrorKind::BrokenPipe {
        PipeError::ReaderGone
    } else {
        PipeError::Io(error)
    }
}

/// Send our verdict, and wait for the peer's.
async fn verdicts(connection: &Connection, ours: u8) -> Result<u8, PipeError> {
    let exchanged = async {
        let mut send = connection.open_uni().await?;
        send.write_all(&[ours]).await?;
        send.finish().map_err(|_| PipeError::Protocol)?;
        let mut theirs = [0];
        let mut recv = connection.accept_uni().await?;
        recv.read_exact(&mut theirs).await?;
        Ok(theirs[0])
    };
    match exchanged.await {
        // The peer had our verdict, and closed: the code is its own.
        Err(PipeError::Lost(error)) => {
            closing_verdict(&error).ok_or_else(|| PipeError::from(error))
        }
        settled => settled,
    }
}

fn closing_verdict(error: &ConnectionError) -> Option<u8> {
    if let ConnectionError::ApplicationClosed(close) = error {
        codes::verdict(close.error_code)
    } else {
        None
    }
}
