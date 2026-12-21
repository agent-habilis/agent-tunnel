//! What a share is doing: who watches, what they asked for, and how many
//! bytes went out. The acceptor records it; the terminal shows it.

use std::collections::VecDeque;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Instant, SystemTime};

/// The requests a [`Snapshot`] keeps, newest first.
const KEPT_REQUESTS: usize = 64;

/// Whether a [`Monitor`] also prints each event, as the plain output does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum Echo {
    /// 1 line per viewer that comes and goes: the output for a pipe or a log.
    Lines,
    /// Nothing: a dashboard draws the share instead.
    Silent,
}

/// 1 viewer connected now.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct Viewer {
    /// Its endpoint id, short.
    pub id: String,
    /// The path the connection took: `ip`, `relay` or `webrtc`.
    pub path: String,
    /// When it connected.
    pub since: Instant,
}

/// 1 request that was answered.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct Request {
    /// `GET`, `POST`, ...
    pub method: String,
    /// The path, with its query.
    pub path: String,
    /// The status of the answer.
    pub status: u16,
    /// The bytes of the answer on the wire.
    pub bytes: u64,
    /// When it was answered.
    pub at: SystemTime,
}

/// The share as it is now.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
#[non_exhaustive]
pub struct Snapshot {
    /// The viewers connected now, oldest first.
    pub viewers: Vec<Viewer>,
    /// The latest requests, newest first.
    pub requests: Vec<Request>,
    /// Requests answered since the start.
    pub served: u64,
    /// Bytes sent since the start, on the wire.
    pub sent: u64,
}

#[derive(Debug, Default)]
struct State {
    viewers: Vec<Viewer>,
    requests: VecDeque<Request>,
    served: u64,
}

/// The record of a share, written by the acceptor and read by the output.
#[derive(Debug)]
pub struct Monitor {
    state: Mutex<State>,
    sent: AtomicU64,
    echo: Echo,
}

impl Monitor {
    /// A monitor that prints each event too, or not, as `echo` says.
    #[must_use]
    pub fn new(echo: Echo) -> Self {
        Self {
            state: Mutex::new(State::default()),
            sent: AtomicU64::new(0),
            echo,
        }
    }

    fn with_state<R>(&self, change: impl FnOnce(&mut State) -> R) -> R {
        change(&mut self.state.lock().expect(
            "the monitor's closures only push and clone: none can panic while it holds the lock",
        ))
    }

    /// A viewer connected over `path`.
    pub fn connected(&self, id: &str, path: &str) {
        if self.echo == Echo::Lines {
            println!("+ {id} connected over {path}");
        }
        let viewer = Viewer {
            id: id.to_owned(),
            path: path.to_owned(),
            since: Instant::now(),
        };
        self.with_state(|state| state.viewers.push(viewer));
    }

    /// The viewer `id` left.
    pub fn disconnected(&self, id: &str) {
        if self.echo == Echo::Lines {
            println!("- {id} disconnected");
        }
        self.with_state(|state| {
            if let Some(index) = state.viewers.iter().position(|viewer| viewer.id == id) {
                state.viewers.remove(index);
            }
        });
    }

    /// A request was answered with `status`, in `bytes` on the wire.
    pub fn served(&self, method: &str, path: &str, status: u16, bytes: u64) {
        self.sent.fetch_add(bytes, Ordering::Relaxed);
        let request = Request {
            method: method.to_owned(),
            path: path.to_owned(),
            status,
            bytes,
            at: SystemTime::now(),
        };
        self.with_state(|state| {
            state.served += 1;
            state.requests.push_front(request);
            state.requests.truncate(KEPT_REQUESTS);
        });
    }

    /// The share as it is now.
    #[must_use]
    pub fn snapshot(&self) -> Snapshot {
        let sent = self.sent.load(Ordering::Relaxed);
        self.with_state(|state| Snapshot {
            viewers: state.viewers.clone(),
            requests: state.requests.iter().cloned().collect(),
            served: state.served,
            sent,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::{Echo, KEPT_REQUESTS, Monitor};

    #[test]
    fn a_viewer_is_listed_until_it_leaves() {
        let monitor = Monitor::new(Echo::Silent);
        monitor.connected("a1", "webrtc");
        monitor.connected("b2", "relay");
        monitor.disconnected("a1");
        let ids: Vec<String> = monitor
            .snapshot()
            .viewers
            .into_iter()
            .map(|viewer| viewer.id)
            .collect();
        assert_eq!(ids, ["b2"], "a1 left; b2 stays, with the path it took");
    }

    #[test]
    fn requests_count_their_bytes_and_keep_the_latest() {
        let monitor = Monitor::new(Echo::Silent);
        for index in 0..KEPT_REQUESTS + 6 {
            monitor.served("GET", &format!("/{index}"), 200, 10);
        }
        let snapshot = monitor.snapshot();
        assert_eq!(snapshot.sent, 700, "70 answers of 10 bytes each");
        assert_eq!(snapshot.served, 70, "every request counts, kept or not");
        assert_eq!(
            snapshot.requests.len(),
            KEPT_REQUESTS,
            "only the latest are kept"
        );
        assert_eq!(snapshot.requests[0].path, "/69", "newest first");
    }
}
