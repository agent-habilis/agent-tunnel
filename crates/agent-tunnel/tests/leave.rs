//! SIGINT, SIGTERM and SIGHUP start the leave. A second SIGINT or SIGTERM ends a leave that hangs.

use std::io::{BufRead as _, BufReader, Lines};
use std::process::{Child, ChildStdout, Command, Stdio};
use std::time::{Duration, Instant};

use agent_tunnel::stops::Stops;
use anyhow::{Context as _, Result, bail};

const CHILD: &str = "AGENT_TUNNEL_LEAVE_CHILD";

/// The program under test, in its own process: the first signal starts a leave that never ends.
/// It does nothing in a normal test run.
#[tokio::test]
async fn child_with_a_hung_leave() -> Result<()> {
    if std::env::var_os(CHILD).is_none() {
        return Ok(());
    }
    let mut stops = Stops::listen()?;
    println!("ready");
    let code = stops.next().await;
    println!("leaving on {code}");
    stops.leave(std::future::pending::<()>()).await;
    Ok(())
}

struct Program {
    child: Child,
    lines: Lines<BufReader<ChildStdout>>,
}

impl Program {
    /// Start [`child_with_a_hung_leave`]. `shell` runs before it in the same process.
    fn start(shell: &str) -> Result<Self> {
        let mut command = Command::new("sh");
        let script = format!("{shell}\nexec \"$0\" \"$@\"");
        command.args(["-c", &script]).arg(std::env::current_exe()?);
        command
            .args(["--exact", "child_with_a_hung_leave", "--nocapture"])
            .env(CHILD, "1")
            .stdout(Stdio::piped());
        let mut child = command.spawn()?;
        let stdout = child.stdout.take().context("the child has no stdout")?;
        let lines = BufReader::new(stdout).lines();
        let mut program = Self { child, lines };
        program.wait_for("ready")?;
        Ok(program)
    }

    fn wait_for(&mut self, end: &str) -> Result<()> {
        for line in self.lines.by_ref() {
            if line?.ends_with(end) {
                return Ok(());
            }
        }
        bail!("the child ended before `{end}`")
    }

    fn send(&self, signal: &str) -> Result<()> {
        let id = self.child.id().to_string();
        Command::new("kill")
            .args([format!("-{signal}"), id])
            .status()?;
        Ok(())
    }

    /// The exit code, or an error if the program is still up after 5 s.
    fn exit_code(&mut self) -> Result<Option<i32>> {
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            if let Some(status) = self.child.try_wait()? {
                return Ok(status.code());
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        self.child.kill()?;
        self.child.wait()?;
        bail!("the second signal did nothing for 5 s")
    }
}

fn two_signals(signal: &str, code: i32) -> Result<()> {
    let mut program = Program::start("")?;
    program.send(signal)?;
    program.wait_for(&format!("leaving on {code}"))?;
    program.send(signal)?;
    assert_eq!(
        program.exit_code()?,
        Some(code),
        "the second signal ends the hung leave with the code of the signal"
    );
    Ok(())
}

#[test]
fn a_second_sigint_ends_a_hung_leave_with_130() -> Result<()> {
    two_signals("INT", 130)
}

#[test]
fn a_second_sigterm_ends_a_hung_leave_with_143() -> Result<()> {
    two_signals("TERM", 143)
}

/// 1 closed terminal can send SIGHUP 2 times, so the second one must not cut the leave.
#[test]
fn a_second_sighup_does_not_end_the_leave() -> Result<()> {
    let mut program = Program::start("")?;
    program.send("HUP")?;
    program.wait_for("leaving on 129")?;
    program.send("HUP")?;
    std::thread::sleep(Duration::from_millis(300));
    assert!(
        program.child.try_wait()?.is_none(),
        "the second SIGHUP ended the leave"
    );
    program.send("TERM")?;
    assert_eq!(
        program.exit_code()?,
        Some(143),
        "a SIGTERM still ends the leave that a SIGHUP left running"
    );
    Ok(())
}

#[test]
fn an_ignored_sighup_stays_ignored() -> Result<()> {
    let mut program = Program::start("trap '' HUP")?;
    program.send("HUP")?;
    std::thread::sleep(Duration::from_millis(300));
    program.send("INT")?;
    program.wait_for("leaving on 130")?;
    program.send("INT")?;
    assert_eq!(
        program.exit_code()?,
        Some(130),
        "a SIGINT ends the leave of a program that ignores SIGHUP"
    );
    Ok(())
}
