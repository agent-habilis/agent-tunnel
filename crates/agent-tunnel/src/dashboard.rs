//! The share in the terminal, as the web dashboard shows it: the link, the
//! status, the viewers and the requests, in cards, drawn with visage-tui.
//!
//! Each card is a component: a coroutine that sets up once and yields its
//! view on each frame, as a visage component does. They read 1 signal, the
//! share as it is now, which the loop writes once a second and on each change
//! on disk; a write is what asks for the next frame.

use std::io::{self, Read as _};
use std::time::{Duration, Instant, SystemTime};

use agent_tunnel::monitor::{Monitor, Request, Snapshot, Viewer};
use agent_tunnel::provider::Provider;
use agent_tunnel_proto::Change;
use anyhow::Result;
use tokio::sync::{broadcast, mpsc};
use visage_tui::{
    Block, Color, Component, Constraint, Line, Signal, Span, Style, Terminal, View, signal,
};

/// How often the loop looks for a new frame: a key or a resize shows this fast.
const FRAME: Duration = Duration::from_millis(100);
/// How often the numbers are sampled: the rate is per second.
const SAMPLE: Duration = Duration::from_secs(1);
/// From this width, Status sits beside Connections.
const WIDE: u16 = 96;

/// What the dashboard shows of the share for the whole run.
#[derive(Debug, Clone)]
pub(crate) struct Dashboard {
    /// What is shared: a folder or a port.
    pub(crate) origin: String,
    /// The link to open.
    pub(crate) link: String,
    /// `live`, `snapshot` or `proxy`.
    pub(crate) mode: &'static str,
}

/// The share now: the monitor's record, and the numbers the loop works out.
#[derive(Debug, Clone, Default)]
struct Live {
    snapshot: Snapshot,
    /// Bytes per second over the last sample.
    rate: u64,
    /// The highest rate so far.
    peak: u64,
    uptime: Duration,
    /// The last change on disk, if any.
    change: Option<String>,
    /// The width of the screen, which picks the layout.
    width: u16,
}

/// Draw the share until ctrl-c, `q` or Esc, then put the terminal back.
pub(crate) async fn run(
    share: Dashboard,
    provider: &Provider,
    monitor: &Monitor,
    mut edits: Option<broadcast::Receiver<Change>>,
) -> Result<()> {
    let mut terminal = Terminal::enter()?;
    let live = Signal::new(Live::default());
    let mut page = page(share, live.clone());
    let mut keys = keys();
    let started = Instant::now();
    let mut frame = tokio::time::interval(FRAME);
    let mut next_sample = Instant::now();
    let mut last_sent = 0;
    let mut drawn = None;
    loop {
        tokio::select! {
            _ = tokio::signal::ctrl_c() => break,
            Some(key) = keys.recv() => {
                // q, Q, or Esc.
                if matches!(key, b'q' | b'Q' | 0x1b) {
                    break;
                }
            }
            Some(Ok(change)) = async { Some(edits.as_mut()?.recv().await) } => {
                let paths = if change.paths.is_empty() { "the folder".to_owned() } else { change.paths.join(" ") };
                live.update(|now| now.change = Some(paths));
            }
            _ = frame.tick() => {}
        }
        let width = terminal.size().width;
        if Instant::now() >= next_sample || live.get().width != width {
            next_sample = Instant::now() + SAMPLE;
            let snapshot = monitor.snapshot();
            let rate = snapshot.sent.saturating_sub(last_sent);
            last_sent = snapshot.sent;
            live.update(|now| {
                now.rate = rate;
                now.peak = now.peak.max(rate);
                now.uptime = started.elapsed();
                now.snapshot = snapshot;
                now.width = width;
            });
        }
        let epoch = signal::epoch();
        if drawn != Some(epoch) {
            terminal.draw(&page.render())?;
            drawn = Some(epoch);
        }
    }
    drop(terminal);
    // The sessions count, for the plain line the shell is left with.
    let sessions = provider.session_count();
    println!(
        "stopped sharing; {sessions} browser{} on WebRTC at the end",
        if sessions == 1 { "" } else { "s" }
    );
    Ok(())
}

/// The keys typed, 1 byte each, from a thread of its own: a read of stdin
/// blocks, and a runtime task blocked on it would hold up the exit.
fn keys() -> mpsc::Receiver<u8> {
    let (sender, receiver) = mpsc::channel(16);
    std::thread::spawn(move || {
        let mut byte = [0_u8; 1];
        while io::stdin().read(&mut byte).is_ok_and(|read| read == 1) {
            if sender.blocking_send(byte[0]).is_err() {
                return;
            }
        }
    });
    receiver
}

/// The page: the bar, the cards, and the hint, each card a component.
fn page(share: Dashboard, live: Signal<Live>) -> Component {
    Component::new(
        #[coroutine]
        move || {
            let mut share_card = share_card(share.clone(), live.clone());
            let mut status = status_card(share.mode, live.clone());
            let mut viewers = connections_card(live.clone());
            let mut requests = activity_card(live.clone());
            loop {
                let wide = live.get().width >= WIDE;
                let (status, viewers, requests) =
                    (status.render(), viewers.render(), requests.render());
                let middle = if wide {
                    let rows = status.height(32).max(viewers.height(64));
                    let row = View::row(
                        1,
                        [
                            (Constraint::Length(34), status),
                            (Constraint::Fill(1), viewers),
                        ],
                    );
                    (Constraint::Length(rows), row)
                } else {
                    (
                        Constraint::Fit,
                        View::column(1, [(Constraint::Fit, status), (Constraint::Fit, viewers)]),
                    )
                };
                yield View::column(
                    1,
                    [
                        (Constraint::Length(1), bar()),
                        (Constraint::Fit, share_card.render()),
                        middle,
                        (Constraint::Fill(1), requests),
                        (Constraint::Length(1), hint()),
                    ],
                );
            }
        },
    )
}

/// The top line: the brand, as the web app's bar.
fn bar() -> View {
    View::text([Line::new([
        Span::styled(" ● ", Style::new().fg(Color::BLUE).bold()),
        Span::styled("agent-tunnel", Style::new().fg(Color::LABEL).bold()),
    ])])
}

fn hint() -> View {
    View::text([Line::new([
        Span::styled(" q", Style::new().fg(Color::LABEL).bold()),
        Span::styled(" or ctrl-c to stop sharing", Style::new().fg(Color::QUIET)),
    ])])
}

/// A badge: a dot and a word in `color`, as the web dashboard's.
fn badge(word: &str, color: Color) -> Line {
    Line::new([
        Span::styled("● ", Style::new().fg(color)),
        Span::styled(word, Style::new().fg(color).bold()),
    ])
}

fn title(text: &str) -> Line {
    Line::from(Span::styled(text, Style::new().fg(Color::LABEL).bold()))
}

fn quiet(text: &str) -> Span {
    Span::styled(text, Style::new().fg(Color::QUIET))
}

/// What is shared, and the link to it.
fn share_card(share: Dashboard, live: Signal<Live>) -> Component {
    Component::new(
        #[coroutine]
        move || {
            // Wrapped, not cut: the whole link, and 1 OSC 8 link across its rows.
            let link = Line::from(
                Span::styled(&share.link, Style::new().fg(Color::BLUE).bold()).linked(&share.link),
            );
            loop {
                let mut lines = vec![
                    Line::new([quiet("Sharing  "), Span::raw(&share.origin)]),
                    link.clone(),
                ];
                if let Some(change) = live.get().change {
                    lines.push(Line::new([quiet("Changed  "), Span::raw(&change)]));
                }
                yield View::block(
                    Block::new(View::wrapped(lines))
                        .title(title("Share"))
                        .badge(badge("sharing", Color::GREEN)),
                );
            }
        },
    )
}

/// The numbers: aggregate only, as the web's Status card.
fn status_card(mode: &'static str, live: Signal<Live>) -> Component {
    Component::new(
        #[coroutine]
        move || loop {
            let now = live.get();
            let rows = [
                ("Viewers", now.snapshot.viewers.len().to_string()),
                ("Rate", format!("{}/s", bytes(now.rate))),
                ("Peak", format!("{}/s", bytes(now.peak))),
                ("Sent", bytes(now.snapshot.sent)),
                ("Requests", now.snapshot.served.to_string()),
                ("Uptime", duration(now.uptime)),
                ("Mode", mode.to_owned()),
            ];
            let lines = rows.map(|(label, value)| {
                Line::new([
                    quiet(&format!("{label:<10}")),
                    Span::styled(&value, Style::new().fg(Color::LABEL).bold()),
                ])
            });
            let (word, color) = if now.snapshot.viewers.is_empty() {
                ("waiting", Color::YELLOW)
            } else {
                ("connected", Color::GREEN)
            };
            yield View::block(
                Block::new(View::text(lines))
                    .title(title("Status"))
                    .badge(badge(word, color)),
            );
        },
    )
}

/// The viewers connected now, with the path each took and for how long.
fn connections_card(live: Signal<Live>) -> Component {
    Component::new(
        #[coroutine]
        move || loop {
            let viewers = live.get().snapshot.viewers;
            let lines: Vec<Line> = if viewers.is_empty() {
                vec![Line::from(quiet("No viewers yet. Open the link to watch."))]
            } else {
                viewers.iter().map(viewer_line).collect()
            };
            yield View::block(Block::new(View::text(lines)).title(title("Connections")));
        },
    )
}

/// 1 viewer: its id, the path it took, and how long it has watched.
fn viewer_line(viewer: &Viewer) -> Line {
    Line::new([
        Span::styled("● ", Style::new().fg(Color::GREEN)),
        Span::styled(&format!("{:<12}", viewer.id), Style::new().fg(Color::LABEL)),
        quiet(&format!("{:<8}", viewer.path)),
        quiet(&duration(viewer.since.elapsed())),
    ])
}

/// The latest requests, newest first.
fn activity_card(live: Signal<Live>) -> Component {
    Component::new(
        #[coroutine]
        move || loop {
            let requests = live.get().snapshot.requests;
            let lines: Vec<Line> = if requests.is_empty() {
                vec![Line::from(quiet("No requests yet."))]
            } else {
                requests.iter().map(request_line).collect()
            };
            yield View::block(Block::new(View::text(lines)).title(title("Activity")));
        },
    )
}

/// 1 request: when, the method, the status (red from 400), the size and the path.
fn request_line(request: &Request) -> Line {
    let status = if request.status >= 400 {
        Color::RED
    } else {
        Color::QUIET
    };
    Line::new([
        quiet(&format!("{:>4}  ", ago(request.at))),
        quiet(&format!("{:<5}", request.method)),
        Span::styled(&format!("{:<4}", request.status), Style::new().fg(status)),
        quiet(&format!("{:>7}  ", bytes(request.bytes))),
        Span::raw(&request.path),
    ])
}

/// `512 B`, `4.2 KB`, `12 MB`: 1 decimal below 10 units, half up.
fn bytes(count: u64) -> String {
    let units = ["B", "KB", "MB", "GB", "TB"];
    let mut unit = 0;
    let mut scale = 1_u64;
    while count >= scale.saturating_mul(1000) && unit + 1 < units.len() {
        scale *= 1000;
        unit += 1;
    }
    // In tenths of the unit, rounded half up.
    let tenths = (u128::from(count) * 10 + u128::from(scale) / 2) / u128::from(scale);
    if unit == 0 || tenths >= 100 {
        format!("{} {}", (tenths + 5) / 10, units[unit])
    } else {
        format!("{}.{} {}", tenths / 10, tenths % 10, units[unit])
    }
}

/// `45s`, `3m 05s`, `2h 10m`.
fn duration(span: Duration) -> String {
    let seconds = span.as_secs();
    match seconds {
        0..60 => format!("{seconds}s"),
        60..3600 => format!("{}m {:02}s", seconds / 60, seconds % 60),
        _ => format!("{}h {:02}m", seconds / 3600, seconds % 3600 / 60),
    }
}

/// How long ago `at` was, short: `now`, `12s`, `3m`, `2h`.
fn ago(at: SystemTime) -> String {
    let seconds = at.elapsed().map_or(0, |span| span.as_secs());
    match seconds {
        0..2 => "now".to_owned(),
        2..60 => format!("{seconds}s"),
        60..3600 => format!("{}m", seconds / 60),
        _ => format!("{}h", seconds / 3600),
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::{bytes, duration};

    #[test]
    fn sizes_read_as_people_say_them() {
        assert_eq!(bytes(512), "512 B", "under 1 KB, whole bytes");
        assert_eq!(bytes(4_200), "4.2 KB", "1 decimal below 10 units");
        assert_eq!(bytes(12_400_000), "12 MB", "no decimal from 10 units");
    }

    #[test]
    fn durations_keep_2_units() {
        assert_eq!(
            duration(Duration::from_secs(45)),
            "45s",
            "seconds alone under a minute"
        );
        assert_eq!(
            duration(Duration::from_secs(185)),
            "3m 05s",
            "minutes and seconds"
        );
        assert_eq!(
            duration(Duration::from_mins(130)),
            "2h 10m",
            "hours and minutes"
        );
    }
}
