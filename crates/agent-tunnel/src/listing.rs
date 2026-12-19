//! The page for a folder with no `index.html`, in the style of Apache's
//! `mod_autoindex`. `web/src/listing.ts` renders the same page:
//! `fixtures/listing-cases.json` is the shared test table.

/// 1 row of a listing: a file or a folder.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct ListEntry {
    /// The file name, not a path.
    pub name: String,
    /// True for a folder.
    pub dir: bool,
    /// Bytes. 0 for a folder.
    pub size: u64,
    /// Milliseconds since the Unix epoch, or `None` if not known.
    pub modified: Option<i64>,
}

use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, utf8_percent_encode};

/// Every byte except the unreserved ones: the same set as the TS side.
const NAME: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'.')
    .remove(b'_')
    .remove(b'~');

const RULE: &str = "<tr><th colspan=\"3\"><hr></th></tr>";

/// `path` is the decoded folder path, with its slashes: `/docs/`.
#[must_use]
pub fn render_listing(path: &str, entries: &[ListEntry]) -> String {
    use std::fmt::Write as _;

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
        "<!DOCTYPE html>\n<html>\n<head>\n<meta charset=\"utf-8\">\n<title>{title}</title>\n</head>\n<body>\n<h1>{title}</h1>\n<table>\n<tr><th>Name</th><th>Last modified</th><th>Size</th></tr>\n{RULE}\n"
    );
    if path != "/" {
        html.push_str("<tr><td><a href=\"../\">Parent Directory</a></td><td>&nbsp;</td><td align=\"right\">-</td></tr>\n");
    }
    for entry in shown {
        let slash = if entry.dir { "/" } else { "" };
        let href = utf8_percent_encode(&entry.name, NAME);
        let name = escape(&entry.name);
        let modified = entry.modified.map_or_else(|| "-".into(), format_modified);
        let size = if entry.dir {
            "-".into()
        } else {
            format_size(entry.size)
        };
        let _ = writeln!(
            html,
            "<tr><td><a href=\"{href}{slash}\">{name}{slash}</a></td><td>{modified}</td><td align=\"right\">{size}</td></tr>"
        );
    }
    html.push_str(RULE);
    html.push_str("\n</table>\n</body>\n</html>\n");
    html
}

/// `512`, `4.0K`, `12K`, `1.2M`: 1 decimal below 10 units, as Apache does.
/// Integer math, half up, so both sides round a tie the same way.
#[must_use]
pub fn format_size(bytes: u64) -> String {
    let mut unit = 1u64;
    let mut label = "";
    for next in ["K", "M", "G", "T"] {
        if bytes < unit * 1024 {
            break;
        }
        unit *= 1024;
        label = next;
    }
    if label.is_empty() {
        return bytes.to_string();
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
    let seconds = ms.div_euclid(1000);
    let (days, of_day) = (seconds.div_euclid(86_400), seconds.rem_euclid(86_400));
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02}",
        of_day / 3600,
        of_day % 3600 / 60
    )
}

/// The proleptic Gregorian date of a day count since 1970-01-01, by Howard
/// Hinnant's `civil_from_days`.
fn civil_from_days(days: i64) -> (i64, i64, i64) {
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

    use super::{ListEntry, format_size, render_listing};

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
            assert_eq!(
                render_listing(&case.path, &entries),
                case.html.join("\n"),
                "{}",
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
