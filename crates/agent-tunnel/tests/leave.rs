//! SIGINT, SIGTERM and SIGHUP start the leave. A second SIGINT or SIGTERM ends a leave that hangs.

use std::io::{BufRead as _, BufReader, Lines};
use std::process::{Child, ChildStdout, Command, Stdio};
use std::time::{Duration, Instant};

use agent_tunnel::leave::Stops;

const CHILD: &str = "AGENT_TUNNEL_LEAVE_CHILD";

/// The program under test, in its own process: the first signal starts a leave that never ends.
/// It does nothing in a normal test run.
#[tokio::test]
async fn child_with_a_hung_leave() {
    if std::env::var_os(CHILD).is_none() {
        return;
    }
    let mut stops = Stops::listen().unwrap();
    println!("ready");
    let code = stops.next().await;
    println!("leaving on {code}");
    stops.leave(std::future::pending::<()>()).await;
}

struct Program {
    child: Child,
    lines: Lines<BufReader<ChildStdout>>,
}

impl Program {
    /// Start [`child_with_a_hung_leave`]. `shell` runs before it in the same process.
    fn start(shell: &str) -> Self {
        let mut child = Command::new("sh")
            .args(["-c", &format!("{shell}\nexec \"$0\" \"$@\"")])
            .arg(std::env::current_exe().unwrap())
            .args(["--exact", "child_with_a_hung_leave", "--nocapture"])
            .env(CHILD, "1")
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let lines = BufReader::new(child.stdout.take().unwrap()).lines();
        let mut program = Self { child, lines };
        program.wait_for("ready");
        program
    }

    fn wait_for(&mut self, end: &str) {
        assert!(
            self.lines.by_ref().any(|line| line.unwrap().ends_with(end)),
            "the child ended before `{end}`"
        );
    }

    fn send(&self, signal: &str) {
        Command::new("kill")
            .args([format!("-{signal}"), self.child.id().to_string()])
            .status()
            .unwrap();
    }

    /// The exit code, or a panic if the program is still up after 5 s.
    fn exit_code(&mut self) -> Option<i32> {
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            if let Some(status) = self.child.try_wait().unwrap() {
                return status.code();
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        self.child.kill().unwrap();
        self.child.wait().unwrap();
        panic!("the second signal did nothing for 5 s");
    }
}

fn two_signals(signal: &str, code: i32) {
    let mut program = Program::start("");
    program.send(signal);
    program.wait_for(&format!("leaving on {code}"));
    program.send(signal);
    assert_eq!(program.exit_code(), Some(code));
}

#[test]
fn a_second_sigint_ends_a_hung_leave_with_130() {
    two_signals("INT", 130);
}

#[test]
fn a_second_sigterm_ends_a_hung_leave_with_143() {
    two_signals("TERM", 143);
}

/// 1 closed terminal can send SIGHUP 2 times, so the second one must not cut the leave.
#[test]
fn a_second_sighup_does_not_end_the_leave() {
    let mut program = Program::start("");
    program.send("HUP");
    program.wait_for("leaving on 129");
    program.send("HUP");
    std::thread::sleep(Duration::from_millis(300));
    assert!(program.child.try_wait().unwrap().is_none());
    program.send("TERM");
    assert_eq!(program.exit_code(), Some(143));
}

#[test]
fn an_ignored_sighup_stays_ignored() {
    let mut program = Program::start("trap '' HUP");
    program.send("HUP");
    std::thread::sleep(Duration::from_millis(300));
    program.send("INT");
    program.wait_for("leaving on 130");
    program.send("INT");
    assert_eq!(program.exit_code(), Some(130));
}
