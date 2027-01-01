//! The page for a folder with no `index.html`: agent-tunnel's bar, the
//! folder as the title, and a card with a row for each name, in the order of
//! Apache's `mod_autoindex`.
//!
//! `web/src/client/utils/listing/index.ts` renders the same page, with the
//! same stylesheet: `fixtures/listing-cases.json` is the shared test table.

use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, utf8_percent_encode};

use crate::list_entry::ListEntry;

/// Every byte except the unreserved ones: the same set as the TS side.
const NAME: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'.')
    .remove(b'_')
    .remove(b'~');

/// The page's stylesheet, inline: the page loads nothing else.
const CSS: &str = include_str!("listing.css");

/// The site's bar: the brand, Home, Docs and App, which is the open one, as
/// this page is a share. From the root of the host that serves the page, and
/// each in a new tab: out of the frame, and a download that runs here goes on.
const BAR: &str = "<header class=\"bar\"><nav class=\"bar-box\" aria-label=\"Main\"><a class=\"brand\" href=\"/\" target=\"_blank\" rel=\"noopener noreferrer\"><svg viewBox=\"206 172 612 680\" aria-hidden=\"true\"><path d=\"M206 478a306 306 0 0 1 612 0V780a72 72 0 0 1-72 72H278a72 72 0 0 1-72-72Z\" fill=\"#34d166\"/><path d=\"M322 478a190 190 0 0 1 380 0V852H322Z\" fill=\"#0a2113\"/><circle cx=\"427\" cy=\"522.625\" r=\"53.125\" fill=\"#a5f0bb\"/><circle cx=\"597\" cy=\"522.625\" r=\"53.125\" fill=\"#a5f0bb\"/></svg>agent-tunnel</a><a class=\"pill\" href=\"/\" target=\"_blank\" rel=\"noopener noreferrer\">Home</a><a class=\"pill\" href=\"/docs\" target=\"_blank\" rel=\"noopener noreferrer\">Docs</a><a class=\"pill\" href=\"/app\" target=\"_blank\" rel=\"noopener noreferrer\" aria-current=\"true\">App</a></nav></header>";

/// The connection, as the dashboard's Status and Transfer cards show a share.
/// On the page from its first paint, so they do not come in after the rows:
/// connected, as the page came through a tunnel, and a dash for each figure.
/// The viewer, which has the tunnel, fills the `data-s` parts.
const STATUS: &str = "<div class=\"cards\" data-agent-tunnel-status><section class=\"card\" aria-labelledby=\"h-status\"><div class=\"card-head\"><h2 id=\"h-status\">Status</h2><span class=\"badge\" data-s=\"badge\" data-tone=\"ok\"><span class=\"dot\"></span><span data-s=\"label\">connected</span></span></div><dl class=\"kv\"><dt>Name</dt><dd data-s=\"name\">—</dd><dt>Path</dt><dd data-s=\"path\">—</dd><dt>Ping</dt><dd data-s=\"ping\">—</dd><dt>Rate</dt><dd data-s=\"rate\">—</dd><dt>Peak</dt><dd data-s=\"peak\">—</dd><dt>Received</dt><dd data-s=\"received\">—</dd><dt>Mode</dt><dd data-s=\"mode\">—</dd></dl></section><section class=\"card transfer\" aria-labelledby=\"h-transfer\"><div class=\"card-head\"><h2 id=\"h-transfer\">Transfer</h2><span class=\"badge rate\" data-s=\"rate-badge\" title=\"Download\"><span aria-hidden=\"true\">↓</span><span class=\"rate-figure\" data-s=\"figure\"><span class=\"rate-digits\">000</span> <span class=\"rate-unit\">KB/s</span></span></span></div><div class=\"bars\" data-s=\"bars\" aria-hidden=\"true\"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div><div class=\"card-foot\"><span>1 min ago</span><span>now</span></div></section></div>";

/// The footer of every site, as visage's `SiteFooter` writes it. The test of the
/// web app's listing compares them.
const FOOT: &str = "<footer class=\"card row row--wrap row--between site-footer\"><a class=\"row habilis-link\" href=\"https://agent-habilis.com\" target=\"_blank\" rel=\"noopener noreferrer\"><svg class=\"habilis-logo\" viewBox=\"0 0 16 16\" aria-hidden=\"true\" xmlns=\"http://www.w3.org/2000/svg\"><rect width=\"16\" height=\"16\" rx=\"3.5\" fill=\"#414141\" xmlns=\"http://www.w3.org/2000/svg\"></rect><rect x=\"2\" y=\"2\" width=\"4\" height=\"12\" rx=\"0.75\" fill=\"#fefefe\" xmlns=\"http://www.w3.org/2000/svg\"></rect><path d=\"M10 7h2v1h-2zM9 8h4v1h-4zM7 9h7v1h-7zM10 10h2v1h-2zM13 10h1v1h-1zM10 11h2v1h-2zM9 12h1v1h-1zM12 12h1v1h-1zM9 13h1v1h-1zM12 13h1v1h-1z\" fill=\"#b8b8b8\" shape-rendering=\"crispEdges\" xmlns=\"http://www.w3.org/2000/svg\"></path></svg><span class=\"stack stack--tight\"><span class=\"strong\">agent-habilis</span><span class=\"label quiet\">primitives for agents</span></span></a><nav class=\"foot-links\" aria-label=\"agent-habilis\"><a class=\"btn btn--sm\" href=\"https://agent-gossip.com\" target=\"_blank\" rel=\"noopener noreferrer\">agent-gossip</a><a class=\"btn btn--sm\" href=\"https://github.com/agent-habilis/agent-graph\" target=\"_blank\" rel=\"noopener noreferrer\">agent-graph</a><a class=\"btn btn--sm\" href=\"https://github.com/agent-habilis/agent-inject\" target=\"_blank\" rel=\"noopener noreferrer\">agent-inject</a></nav></footer>";

/// 1 row of the card: an icon, the name, and when it changed and its size,
/// if known. A file opens in a tab of its own, where the browser shows it as
/// it shows any file; a folder opens in place.
fn row(href: &str, icon: &str, name: &str, modified: &str, size: &str) -> String {
    let tab = if icon == "file" {
        " target=\"_blank\" rel=\"noopener\""
    } else {
        ""
    };
    format!(
        "<li><a href=\"{href}\"{tab}><span class=\"i i-{icon}\"></span><span class=\"name\">{name}</span><span class=\"modified\">{modified}</span><span class=\"size\">{size}</span></a></li>\n"
    )
}

/// `path` is the decoded folder path, with its slashes: `/docs/`.
#[must_use]
pub fn render_listing(path: &str, entries: &[ListEntry]) -> String {
    let mut shown: Vec<&ListEntry> = entries
        .iter()
        .filter(|entry| !entry.name.starts_with('.'))
        .collect();
    shown.sort_by(|left, right| {
        right
            .dir
            .cmp(&left.dir)
            .then_with(|| left.name.cmp(&right.name))
    });

    let title = format!("Index of {}", escape(path));
    let mut html = format!(
        "<!DOCTYPE html>\n<html lang=\"en\" style=\"color-scheme:dark;background:#000\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"color-scheme\" content=\"dark\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, viewport-fit=cover\">\n<title>{title}</title>\n<style>{CSS}</style>\n</head>\n<body>\n{BAR}\n<main>\n<div class=\"head\"><h1>{title}</h1><button class=\"btn btn--primary\" type=\"button\" data-agent-tunnel-download>Download</button></div>\n<ul class=\"files\">\n"
    );
    if path != "/" {
        html.push_str(&row("../", "up", "Parent Directory", "", ""));
    }
    if shown.is_empty() {
        html.push_str("<li class=\"empty\">This folder is empty</li>\n");
    }
    for entry in shown {
        let slash = if entry.dir { "/" } else { "" };
        let href = format!("{}{slash}", utf8_percent_encode(&entry.name, NAME));
        let name = format!("{}{slash}", escape(&entry.name));
        let modified = entry.modified.map_or_else(|| "-".into(), format_modified);
        let size = if entry.dir {
            "-".into()
        } else {
            format_size(entry.size)
        };
        let icon = if entry.dir { "folder" } else { "file" };
        html.push_str(&row(&href, icon, &name, &modified, &size));
    }
    html.push_str("</ul>\n");
    html.push_str(STATUS);
    html.push_str("\n</main>\n");
    html.push_str(FOOT);
    html.push_str("\n</body>\n</html>\n");
    html
}

/// `4.0K`, `12K`, `1.2M`: 1 decimal below 10 units, as Apache does.
///
/// From K: any bytes at all are at least `1.0K`, so no size takes a unit of
/// its own. Integer math, half up, so both sides round a tie the same way.
#[must_use]
pub fn format_size(bytes: u64) -> String {
    if bytes == 0 {
        return "0K".to_owned();
    }
    let bytes = bytes.max(1024);
    let mut unit = 1024u64;
    let mut label = "K";
    for next in ["M", "G", "T"] {
        if bytes < unit * 1024 {
            break;
        }
        unit *= 1024;
        label = next;
    }
    let round =
        |scale: u128| (u128::from(bytes) * scale * 2 + u128::from(unit)) / (2 * u128::from(unit));
    let tenths = round(10);
    if tenths < 100 {
        format!("{}.{}{label}", tenths / 10, tenths % 10)
    } else {
        format!("{}{label}", round(1))
    }
}

/// `2025-12-07 10:00`, in UTC.
fn format_modified(ms: i64) -> String {
    let (days, of_day) = days_of(ms);
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02}",
        of_day / 3600,
        of_day % 3600 / 60
    )
}

/// The day count since 1970-01-01 of a time in milliseconds since the Unix
/// epoch, and the second of that day.
pub(crate) fn days_of(ms: i64) -> (i64, i64) {
    let seconds = ms.div_euclid(1000);
    (seconds.div_euclid(86_400), seconds.rem_euclid(86_400))
}

/// The proleptic Gregorian date of a day count since 1970-01-01, by Howard
/// Hinnant's `civil_from_days`.
pub(crate) fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let shifted = days + 719_468;
    let era = shifted.div_euclid(146_097);
    let doe = shifted.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

fn escape(text: &str) -> String {
    let mut escaped = String::with_capacity(text.len());
    for char in text.chars() {
        let entity = match char {
            '&' => "&amp;",
            '<' => "&lt;",
            '>' => "&gt;",
            '"' => "&quot;",
            '\'' => "&#39;",
            _ => {
                escaped.push(char);
                continue;
            }
        };
        escaped.push_str(entity);
    }
    escaped
}

#[cfg(test)]
mod tests {
    use anyhow::Result;
    use serde::Deserialize;

    use super::{CSS, ListEntry, format_size, render_listing};

    const TABLE: &str = include_str!("../../../fixtures/listing-cases.json");

    /// The shared cases of `fixtures/listing-cases.json`, which the browser
    /// provider runs too.
    #[derive(Deserialize)]
    struct Table {
        cases: Vec<Case>,
        sizes: Vec<(u64, String)>,
    }

    #[derive(Deserialize)]
    struct Case {
        name: String,
        path: String,
        entries: Vec<Entry>,
        html: Vec<String>,
    }

    #[derive(Deserialize)]
    struct Entry {
        name: String,
        dir: bool,
        size: u64,
        modified: Option<i64>,
    }

    impl From<Entry> for ListEntry {
        fn from(entry: Entry) -> Self {
            Self {
                name: entry.name,
                dir: entry.dir,
                size: entry.size,
                modified: entry.modified,
            }
        }
    }

    #[test]
    fn the_shared_listing_cases_render() -> Result<()> {
        let table: Table = serde_json::from_str(TABLE)?;
        for case in table.cases {
            let entries: Vec<ListEntry> = case.entries.into_iter().map(ListEntry::from).collect();
            // `{css}` stands for the stylesheet that both providers inline.
            let page = case.html.join("\n");
            let pieces: Vec<&str> = page.split("{css}").collect();
            let expected = pieces.join(CSS);
            assert_eq!(
                render_listing(&case.path, &entries),
                expected,
                "the page both providers render: {}",
                case.name
            );
        }
        Ok(())
    }

    #[test]
    fn the_shared_sizes_format() -> Result<()> {
        let table: Table = serde_json::from_str(TABLE)?;
        for (size, text) in table.sizes {
            assert_eq!(
                format_size(size),
                text,
                "{size} bytes, as the shared table writes them"
            );
        }
        Ok(())
    }
}
