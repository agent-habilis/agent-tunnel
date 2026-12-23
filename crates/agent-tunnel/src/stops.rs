//! How the program ends: on SIGINT, SIGTERM or SIGHUP, with a goodbye to the viewers.

use std::future::Future;
use std::io;

use tokio::signal::unix::{Signal, SignalKind, signal};

/// The signals that stop the program. Listen once, and keep the value: a signal that comes while
/// nothing waits for it is then held, not lost.
#[derive(Debug)]
pub struct Stops {
    interrupt: Signal,
    terminate: Signal,
    /// `None` if the program started with SIGHUP ignored, as under `nohup`: it stays ignored.
    hangup: Option<Signal>,
}

impl Stops {
    /// # Errors
    /// A signal handler does not install.
    pub fn listen() -> io::Result<Self> {
        let hangup = if ignored(libc::SIGHUP) {
            None
        } else {
            Some(signal(SignalKind::hangup())?)
        };
        Ok(Self {
            interrupt: signal(SignalKind::interrupt())?,
            terminate: signal(SignalKind::terminate())?,
            hangup,
        })
    }

    /// Wait for the next signal. Returns the exit code of a process that the signal ends.
    pub async fn next(&mut self) -> i32 {
        let Self {
            interrupt,
            terminate,
            hangup,
        } = self;
        let kind = tokio::select! {
            _ = interrupt.recv() => libc::SIGINT,
            _ = terminate.recv() => libc::SIGTERM,
            () = received(hangup) => libc::SIGHUP,
        };
        128 + kind
    }

    /// Run `leave`, the orderly end of the program. A SIGINT or SIGTERM during it ends the
    /// process at once: tokio keeps the default action off, so without this a hung leave has no
    /// way out. A SIGHUP does not: 1 closed terminal can send 2. The program writes no file, so
    /// nothing stays behind.
    pub async fn leave<T>(&mut self, leave: impl Future<Output = T>) -> T {
        tokio::select! {
            out = leave => out,
            _ = self.interrupt.recv() => std::process::exit(128 + libc::SIGINT),
            _ = self.terminate.recv() => std::process::exit(128 + libc::SIGTERM),
        }
    }
}

async fn received(signal: &mut Option<Signal>) {
    match signal {
        Some(signal) => {
            signal.recv().await;
        }
        None => std::future::pending().await,
    }
}

/// Is the action of signal `number` to ignore it?
#[expect(unsafe_code, reason = "neither std nor tokio reads a signal action")]
fn ignored(number: i32) -> bool {
    let mut action = std::mem::MaybeUninit::<libc::sigaction>::uninit();
    // SAFETY: a null new action changes nothing, and the call fills `action` when it returns 0.
    unsafe {
        libc::sigaction(number, std::ptr::null(), action.as_mut_ptr()) == 0
            && action.assume_init().sa_sigaction == libc::SIG_IGN
    }
}
