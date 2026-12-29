//! 2 ends of a pipe on loopback.

use std::ffi::OsString;
use std::future::{self, Future};
use std::io;
use std::path::Path;
use std::pin::Pin;
use std::task::{Context, Poll};
use std::time::Duration;

use agent_tunnel::pipe::{Link, Local, PipeError, PipeHost, guest, pump};
use agent_tunnel::provider::Reach;
use agent_tunnel_proto::{PIPE_ALPN, PipeHello, PipeMode, PipeReply, encode_head, read_head};
use anyhow::{Context as _, Result};
use habilis_network_iroh_webrtc_transport::iroh::endpoint::presets;
use habilis_network_iroh_webrtc_transport::iroh::{Endpoint, RelayMode};
use tokio::io::{
    AsyncReadExt as _, AsyncWrite, AsyncWriteExt as _, DuplexStream, duplex, empty, sink,
};
use tokio::sync::oneshot;
use tokio::task::JoinSet;
use tokio::time::{sleep, timeout};

/// Far more than loopback needs, and less than the idle timeout of 30 s: a
/// test that waits for that one fails.
const SOON: Duration = Duration::from_secs(15);

async fn links(mode: PipeMode) -> Result<(Link, Link)> {
    let host = PipeHost::bind(Reach::Local, mode).await?;
    let joining = guest::join(Reach::Local, host.address(), host.token(), mode);
    let (ours, theirs) = tokio::try_join!(host.accept(), joining)?;
    Ok((ours, theirs))
}

fn forever() -> impl Future<Output = ()> {
    future::pending()
}

/// An output that says when the pipe blocks on it, or is done with it.
struct Watched<Inner> {
    output: Inner,
    reached: Option<oneshot::Sender<()>>,
}

impl<Inner> Watched<Inner> {
    fn new(output: Inner) -> (Self, impl Future<Output = ()>) {
        let (reached, told) = oneshot::channel();
        let watched = Self {
            output,
            reached: Some(reached),
        };
        (watched, async {
            told.await.ok();
        })
    }

    fn tell(&mut self) {
        if let Some(reached) = self.reached.take() {
            reached.send(()).ok();
        }
    }
}

impl<Inner: AsyncWrite + Unpin> AsyncWrite for Watched<Inner> {
    fn poll_write(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        bytes: &[u8],
    ) -> Poll<io::Result<usize>> {
        let written = Pin::new(&mut self.output).poll_write(context, bytes);
        if written.is_pending() {
            self.tell();
        }
        written
    }

    fn poll_flush(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.output).poll_flush(context)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<io::Result<()>> {
        self.tell();
        Pin::new(&mut self.output).poll_shutdown(context)
    }
}

fn command(line: &str, mode: PipeMode) -> Result<Local, PipeError> {
    let line: Vec<OsString> = vec!["sh".into(), "-c".into(), line.into()];
    Local::command(&line, mode)
}

/// A local end, and the test's hands on it: its stdin, its stdout.
fn by_hand() -> (Local, DuplexStream, DuplexStream) {
    let (stdin, input) = duplex(1 << 16);
    let (output, stdout) = duplex(1 << 16);
    (Local::new(input, output), stdin, stdout)
}

/// Run a one-way pipe from `sender`, and give both results and what arrived.
async fn send(
    sender: Result<Local, PipeError>,
) -> Result<(Result<(), PipeError>, Result<(), PipeError>, Vec<u8>)> {
    let (ours, theirs) = links(PipeMode::OneWay).await?;
    let (output, mut stdout) = duplex(1 << 16);
    let mut received = Vec::new();
    let (sent, got, read) = timeout(SOON, async {
        tokio::join!(
            pump::run(ours, sender, forever()),
            pump::run(theirs, Ok(Local::new(empty(), output)), forever()),
            stdout.read_to_end(&mut received),
        )
    })
    .await?;
    read?;
    Ok((sent, got, received))
}

#[tokio::test]
async fn megabytes_arrive_byte_for_byte() -> Result<()> {
    let bytes: Vec<u8> = (0..8_000_000u32).map(|i| (i % 251) as u8).collect();
    let input = io::Cursor::new(bytes.clone());
    let (sent, got, received) = send(Ok(Local::new(input, sink()))).await?;
    sent?;
    got?;
    assert!(received == bytes, "every byte, in order");
    Ok(())
}

#[tokio::test]
async fn nothing_to_send_is_a_success() -> Result<()> {
    let (sent, got, received) = send(Ok(Local::new(empty(), sink()))).await?;
    sent?;
    got?;
    assert!(received.is_empty(), "no bytes, and no error");
    Ok(())
}

#[tokio::test]
async fn a_command_that_fails_fails_the_receiver_too() -> Result<()> {
    let (sent, got, received) = send(command("echo part; exit 7", PipeMode::OneWay)).await?;
    assert!(
        matches!(sent, Err(PipeError::CommandFailed(7))),
        "the sender reports its command, got {sent:?}"
    );
    assert!(
        matches!(got, Err(PipeError::PeerCommandFailed(7))),
        "the receiver must not take a part for the whole, got {got:?}"
    );
    assert_eq!(received, b"part\n", "what the command wrote still arrives");
    Ok(())
}

#[tokio::test]
async fn a_command_that_does_not_start_fails_both() -> Result<()> {
    let missing = Local::command(&["/no/such/program".into()], PipeMode::OneWay);
    let (sent, got, _) = send(missing).await?;
    assert!(
        matches!(sent, Err(PipeError::Spawn { .. })),
        "the sender names the program, got {sent:?}"
    );
    assert!(
        matches!(got, Err(PipeError::PeerFailed)),
        "the receiver does not read it as an empty transfer, got {got:?}"
    );
    Ok(())
}

#[tokio::test]
async fn the_sender_waits_until_the_receiver_wrote_it_all() -> Result<()> {
    let (ours, theirs) = links(PipeMode::OneWay).await?;
    // The receiver's output takes 1 byte, and nobody reads it yet.
    let (output, mut stdout) = duplex(1);
    let receiving = tokio::spawn(pump::run(
        theirs,
        Ok(Local::new(empty(), output)),
        forever(),
    ));
    let input = io::Cursor::new(b"hello".to_vec());
    let mut sending = tokio::spawn(pump::run(ours, Ok(Local::new(input, sink())), forever()));
    assert!(
        timeout(Duration::from_secs(1), &mut sending).await.is_err(),
        "bytes that are not written yet are not a success"
    );
    let mut text = String::new();
    stdout.read_to_string(&mut text).await?;
    assert_eq!(text, "hello", "the slow reader gets it all");
    timeout(SOON, sending).await???;
    timeout(SOON, receiving).await???;
    Ok(())
}

#[tokio::test]
async fn a_line_arrives_at_once_and_each_direction_ends_alone() -> Result<()> {
    let (ours, theirs) = links(PipeMode::TwoWay).await?;
    let (local, mut stdin, mut stdout) = by_hand();
    let host = tokio::spawn(pump::run(ours, Ok(local), forever()));
    let (peer, mut peer_stdin, mut peer_stdout) = by_hand();
    let joined = tokio::spawn(pump::run(theirs, Ok(peer), forever()));

    let mut line = [0; 3];
    for _ in 0..3 {
        stdin.write_all(b"hi\n").await?;
        timeout(SOON, peer_stdout.read_exact(&mut line)).await??;
        assert_eq!(&line, b"hi\n", "a line does not wait for more");
        peer_stdin.write_all(b"yo\n").await?;
        timeout(SOON, stdout.read_exact(&mut line)).await??;
        assert_eq!(&line, b"yo\n", "nor does the answer");
    }

    drop(stdin);
    let mut rest = Vec::new();
    timeout(SOON, peer_stdout.read_to_end(&mut rest)).await??;
    assert!(rest.is_empty(), "the end of 1 direction arrives");
    peer_stdin.write_all(b"more").await?;
    drop(peer_stdin);
    timeout(SOON, stdout.read_to_end(&mut rest)).await??;
    assert_eq!(rest, b"more", "and the other one goes on after it");

    timeout(SOON, host).await???;
    timeout(SOON, joined).await???;
    Ok(())
}

#[tokio::test]
async fn a_peer_drives_a_command() -> Result<()> {
    let (ours, theirs) = links(PipeMode::TwoWay).await?;
    let host = tokio::spawn(pump::run(
        ours,
        command("tr a-z A-Z", PipeMode::TwoWay),
        forever(),
    ));
    let (local, mut stdin, mut stdout) = by_hand();
    let joined = tokio::spawn(pump::run(theirs, Ok(local), forever()));
    stdin.write_all(b"hello").await?;
    drop(stdin);
    let mut text = String::new();
    timeout(SOON, stdout.read_to_string(&mut text)).await??;
    assert_eq!(text, "HELLO", "stdin goes in, stdout comes back");
    timeout(SOON, host).await???;
    timeout(SOON, joined).await???;
    Ok(())
}

#[tokio::test]
async fn a_command_that_ends_first_ends_the_pipe() -> Result<()> {
    let (ours, theirs) = links(PipeMode::TwoWay).await?;
    let host = tokio::spawn(pump::run(
        ours,
        command("echo bye", PipeMode::TwoWay),
        forever(),
    ));
    // This stdin never ends, as that of a terminal does.
    let (local, _stdin, mut stdout) = by_hand();
    let joined = tokio::spawn(pump::run(theirs, Ok(local), forever()));
    let mut text = String::new();
    timeout(SOON, stdout.read_to_string(&mut text)).await??;
    assert_eq!(text, "bye\n", "the output of the command");
    timeout(SOON, host).await???;
    timeout(SOON, joined).await???;
    Ok(())
}

#[tokio::test]
async fn a_command_that_nobody_reads_is_ended() -> Result<()> {
    let (ours, theirs) = links(PipeMode::TwoWay).await?;
    let ended = async {
        tokio::join!(
            pump::run(ours, command("yes", PipeMode::TwoWay), forever()),
            pump::run(
                theirs,
                command("head -c 4 >&2", PipeMode::TwoWay),
                forever()
            ),
        )
    };
    let (host, joined) = timeout(SOON, ended).await?;
    host?;
    joined?;
    Ok(())
}

/// Completes when the file has this text.
async fn holds(file: &Path, text: &str) {
    while std::fs::read_to_string(file).unwrap_or_default() != text {
        sleep(Duration::from_millis(20)).await;
    }
}

#[tokio::test]
async fn the_chat_of_the_docs() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let side = |name: &str| {
        let dir = dir.path().join(name);
        std::fs::create_dir(&dir)?;
        std::fs::write(dir.join("out.txt"), "")?;
        let line = format!(
            "cd '{}'; tail -n +1 -f out.txt & cat > in.txt; kill $!",
            dir.display()
        );
        anyhow::Ok((command(&line, PipeMode::TwoWay), dir))
    };
    let (ours, theirs) = links(PipeMode::TwoWay).await?;
    let (local, alice) = side("alice")?;
    let (stop, stopped) = oneshot::channel::<()>();
    let host = tokio::spawn(pump::run(ours, local, async {
        stopped.await.ok();
    }));
    let (peer, bob) = side("bob")?;
    let joined = tokio::spawn(pump::run(theirs, peer, forever()));

    for (from, to, text) in [
        (&alice, &bob, "tests pass, want the build?\n"),
        (&bob, &alice, "yes\n"),
    ] {
        std::fs::write(from.join("out.txt"), text)?;
        timeout(SOON, holds(&to.join("in.txt"), text))
            .await
            .with_context(|| format!("{text:?} arrives while both stay open"))?;
    }

    stop.send(()).ok().context("the host runs until now")?;
    let host = timeout(SOON, host).await??;
    assert!(matches!(host, Err(PipeError::Stopped)), "got {host:?}");
    let joined = timeout(SOON, joined).await??;
    assert!(
        matches!(joined, Err(PipeError::PeerStopped)),
        "the other agent learns at once that the chat is over, got {joined:?}"
    );
    Ok(())
}

#[tokio::test]
async fn a_peer_that_stops_is_not_an_end_of_file() -> Result<()> {
    let (ours, theirs) = links(PipeMode::OneWay).await?;
    let (mut stdin, input) = duplex(64);
    stdin.write_all(b"part").await?;
    let sender = pump::run(
        ours,
        Ok(Local::new(input, sink())),
        sleep(Duration::from_millis(500)),
    );
    let receiver = pump::run(theirs, Ok(Local::new(empty(), sink())), forever());
    let (sent, got) = timeout(SOON, async { tokio::join!(sender, receiver) }).await?;
    assert!(matches!(sent, Err(PipeError::Stopped)), "got {sent:?}");
    assert!(
        matches!(got, Err(PipeError::PeerStopped)),
        "a part is not the whole, got {got:?}"
    );
    Ok(())
}

#[tokio::test]
async fn a_reader_that_leaves_stops_the_sender() -> Result<()> {
    let (ours, theirs) = links(PipeMode::OneWay).await?;
    let (output, stdout) = duplex(16);
    drop(stdout);
    let sender = pump::run(ours, command("yes", PipeMode::OneWay), forever());
    let receiver = pump::run(theirs, Ok(Local::new(empty(), output)), forever());
    let (sent, got) = timeout(SOON, async { tokio::join!(sender, receiver) }).await?;
    assert!(matches!(got, Err(PipeError::ReaderGone)), "got {got:?}");
    assert!(matches!(sent, Err(PipeError::PeerStopped)), "got {sent:?}");
    Ok(())
}

#[tokio::test]
async fn only_the_first_guest_with_the_ticket_gets_the_pipe() -> Result<()> {
    let mode = PipeMode::OneWay;
    let host = PipeHost::bind(Reach::Local, mode).await?;
    let address = host.address();
    let token = host.token();
    let guests = async {
        let wrong = guest::join(Reach::Local, address.clone(), [0; 16], mode).await;
        assert!(
            matches!(wrong, Err(PipeError::WrongToken)),
            "the addressess alone does not open the pipe, got {wrong:?}"
        );
        let crossed = guest::join(Reach::Local, address.clone(), token, PipeMode::TwoWay).await;
        assert!(
            matches!(crossed, Err(PipeError::WrongMode)),
            "join does not take the pipe of send, got {crossed:?}"
        );
        // Neither of them used the ticket up.
        guest::join(Reach::Local, address.clone(), token, mode).await
    };
    let (ours, theirs) = Box::pin(timeout(SOON, async {
        tokio::try_join!(host.accept(), guests)
    }))
    .await??;
    let late = timeout(SOON, guest::join(Reach::Local, address, token, mode)).await?;
    assert!(
        matches!(late, Err(PipeError::Taken)),
        "a ticket works once, got {late:?}"
    );
    let input = io::Cursor::new(b"x".to_vec());
    let (sent, got) = timeout(SOON, async {
        tokio::join!(
            pump::run(ours, Ok(Local::new(input, sink())), forever()),
            pump::run(theirs, Ok(Local::new(empty(), sink())), forever()),
        )
    })
    .await?;
    sent?;
    got?;
    Ok(())
}

#[tokio::test]
async fn a_failure_counts_though_the_peer_reads_no_more() -> Result<()> {
    // `sleep` keeps the stdout of the shell open, so only the peer that stops
    // to read ends that direction.
    let line = "sleep 5 & exit 7";
    let (ours, theirs) = links(PipeMode::TwoWay).await?;
    let (host, joined) = timeout(SOON, async {
        tokio::join!(
            pump::run(ours, command(line, PipeMode::TwoWay), forever()),
            pump::run(theirs, command(line, PipeMode::TwoWay), forever()),
        )
    })
    .await?;
    for result in [host, joined] {
        assert!(
            matches!(
                result,
                Err(PipeError::CommandFailed(7) | PipeError::PeerCommandFailed(7))
            ),
            "a command that failed by itself is a failure, got {result:?}"
        );
    }
    Ok(())
}

async fn fail_before_the_pump_looks() -> Result<()> {
    let (ours, theirs) = links(PipeMode::TwoWay).await?;
    let local = command("sleep 5 & exit 7", PipeMode::TwoWay);
    let peer = command("exit 0", PipeMode::TwoWay);
    let joined = tokio::spawn(pump::run(theirs, peer, forever()));
    // The command failed, and the peer reads no more.
    sleep(Duration::from_millis(300)).await;
    let host = timeout(SOON, pump::run(ours, local, forever())).await?;
    assert!(
        matches!(host, Err(PipeError::CommandFailed(7))),
        "the command failed first, got {host:?}"
    );
    let joined = timeout(SOON, joined).await??;
    assert!(
        matches!(joined, Err(PipeError::PeerCommandFailed(7))),
        "and the peer learns it, got {joined:?}"
    );
    Ok(())
}

#[tokio::test]
async fn a_failure_before_the_pump_looks_counts_too() -> Result<()> {
    // Which of the 2 the pump sees first is up to chance.
    let mut tries = JoinSet::new();
    for _ in 0..8 {
        tries.spawn(fail_before_the_pump_looks());
    }
    while let Some(tried) = tries.join_next().await {
        tried??;
    }
    Ok(())
}

#[tokio::test]
async fn a_peer_that_leaves_ends_the_wait_for_a_command() -> Result<()> {
    let (ours, theirs) = links(PipeMode::TwoWay).await?;
    // Both directions end at once, and the command goes on.
    let local = command("exec sleep 60 >&-", PipeMode::TwoWay);
    let host = pump::run(ours, local, forever());
    // The peer leaves when the direction of the host ended.
    let (output, ended) = Watched::new(sink());
    let joined = pump::run(theirs, Ok(Local::new(empty(), output)), ended);
    let (host, _) = timeout(SOON, async { tokio::join!(host, joined) }).await?;
    assert!(
        matches!(host, Err(PipeError::PeerStopped)),
        "nobody waits for the command any more, got {host:?}"
    );
    Ok(())
}

#[tokio::test]
async fn a_peer_that_leaves_ends_a_write_that_blocks() -> Result<()> {
    let (ours, theirs) = links(PipeMode::OneWay).await?;
    let input = io::Cursor::new(b"hello".to_vec());
    // The output takes 1 byte, and nobody reads it.
    let (output, _stdout) = duplex(1);
    let (output, blocked) = Watched::new(output);
    // The peer leaves when the write blocks.
    let sender = pump::run(ours, Ok(Local::new(input, sink())), blocked);
    let receiver = pump::run(theirs, Ok(Local::new(empty(), output)), forever());
    let (_, got) = timeout(SOON, async { tokio::join!(sender, receiver) }).await?;
    assert!(matches!(got, Err(PipeError::PeerStopped)), "got {got:?}");
    Ok(())
}

#[tokio::test]
async fn a_peer_that_hangs_up_does_not_block_the_guest() -> Result<()> {
    let mode = PipeMode::OneWay;
    let host = PipeHost::bind(Reach::Local, mode).await?;
    let endpoint: Endpoint = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Disabled)
        .bind()
        .await?;
    let guests = async {
        // The guest is connected, and says hello after the other one is gone.
        let guest = endpoint.connect(host.address(), PIPE_ALPN).await?;
        let silent = endpoint.connect(host.address(), PIPE_ALPN).await?;
        silent.close(0u32.into(), b"");
        sleep(Duration::from_millis(500)).await;
        let (mut send, mut recv) = guest.open_bi().await?;
        let token = host.token();
        send.write_all(&encode_head(&PipeHello { token, mode })?)
            .await?;
        let reply: PipeReply = read_head(&mut recv).await?;
        anyhow::Ok(reply)
    };
    let (link, reply) = timeout(Duration::from_secs(5), async {
        tokio::join!(host.accept(), guests)
    })
    .await
    .context("the host answers the guest")?;
    link?;
    assert_eq!(reply?, PipeReply::Accepted, "the ticket is not used yet");
    Ok(())
}

#[tokio::test]
async fn a_host_gives_1_link_to_all_its_callers() -> Result<()> {
    let mode = PipeMode::OneWay;
    let host = PipeHost::bind(Reach::Local, mode).await?;
    let joining = guest::join(Reach::Local, host.address(), host.token(), mode);
    let (first, second, guest) = Box::pin(timeout(SOON, async {
        tokio::join!(host.accept(), host.accept(), joining)
    }))
    .await
    .context("the call that got no guest ends too")?;
    guest?;
    let (won, lost) = if first.is_ok() {
        (first, second)
    } else {
        (second, first)
    };
    assert!(won.is_ok(), "1 of the calls has the guest, got {won:?}");
    assert!(
        matches!(lost, Err(PipeError::Taken)),
        "the ticket is used, got {lost:?}"
    );
    Ok(())
}

#[cfg(unix)]
#[tokio::test]
async fn a_signal_ends_the_wait_for_a_ticket_on_stdin() -> Result<()> {
    use std::os::unix::process::ExitStatusExt as _;
    use std::process::Stdio;

    use tokio::process::Command;

    // Too early, the signal just kills a program that does not listen yet: a
    // slow machine gets more time.
    for wait in [1, 2, 4, 8] {
        let mut recv = Command::new(env!("CARGO_BIN_EXE_agent-tunnel"))
            .args(["pipe", "recv", "-"])
            .stdin(Stdio::piped())
            .kill_on_drop(true)
            .spawn()?;
        // Held open: a terminal does not end by itself.
        let _stdin = recv.stdin.take();
        let pid = recv.id().context("it runs")?.to_string();
        sleep(Duration::from_secs(wait)).await;
        Command::new("kill").args(["-TERM", &pid]).status().await?;
        let status = timeout(SOON, recv.wait())
            .await
            .context("SIGTERM ends it")??;
        if status.signal() != Some(15) {
            assert_eq!(
                status.code(),
                Some(143),
                "a shell reports SIGTERM as 128 + 15"
            );
            return Ok(());
        }
    }
    anyhow::bail!("it never listened for the signal")
}
