//! A grid of styled cells, and the escape codes that turn 1 grid into the next.

use crate::line::Line;
use crate::rect::Rect;
use crate::style::Style;

/// 1 cell: what it shows, and how.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct Cell {
    /// The character, or empty for the right half of a wide character.
    pub symbol: String,
    /// How it is drawn.
    pub style: Style,
    /// The URL of the hyperlink it is part of.
    pub link: Option<String>,
}

impl Default for Cell {
    fn default() -> Self {
        Self {
            symbol: " ".to_owned(),
            style: Style::new(),
            link: None,
        }
    }
}

/// The cells of an area, row by row.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Buffer {
    area: Rect,
    cells: Vec<Cell>,
}

impl Buffer {
    /// A blank buffer over `area`.
    #[must_use]
    pub fn new(area: Rect) -> Self {
        let count = usize::from(area.width) * usize::from(area.height);
        Self {
            area,
            cells: vec![Cell::default(); count],
        }
    }

    /// The area it covers.
    #[must_use]
    pub fn area(&self) -> Rect {
        self.area
    }

    fn index(&self, column: u16, row: u16) -> Option<usize> {
        let area = self.area;
        let inside =
            (area.left..area.right()).contains(&column) && (area.top..area.bottom()).contains(&row);
        inside.then(|| {
            usize::from(row - area.top) * usize::from(area.width) + usize::from(column - area.left)
        })
    }

    /// The cell at (`column`, `row`), if it is in the buffer.
    #[must_use]
    pub fn cell(&self, column: u16, row: u16) -> Option<&Cell> {
        self.index(column, row).map(|index| &self.cells[index])
    }

    /// Set the cell at (`column`, `row`) to `symbol` in `style`.
    pub fn put(&mut self, column: u16, row: u16, symbol: &str, style: Style) {
        let cell = Cell {
            symbol: symbol.to_owned(),
            style,
            link: None,
        };
        self.put_cell(column, row, cell);
    }

    /// Set the cell at (`column`, `row`).
    pub fn put_cell(&mut self, column: u16, row: u16, cell: Cell) {
        if let Some(index) = self.index(column, row) {
            self.cells[index] = cell;
        }
    }

    /// Write `line` from (`column`, `row`), in at most `width` columns. Text
    /// that does not fit ends with `…`. Returns the columns used.
    pub fn put_line(&mut self, column: u16, row: u16, line: &Line, width: u16) -> u16 {
        let fits = line.width() <= usize::from(width);
        // Room for the ellipsis, when it does not fit.
        let limit = if fits { width } else { width.saturating_sub(1) };
        let characters = line
            .spans
            .iter()
            .flat_map(|span| span.text.chars().map(move |character| (character, span)));
        let mut used = 0_u16;
        for (character, span) in characters {
            let wide = char_width(character);
            if wide == 0 {
                continue;
            }
            if used + wide > limit {
                break;
            }
            let cell = |symbol: String| Cell {
                symbol,
                style: span.style,
                link: span.link.clone(),
            };
            self.put_cell(column + used, row, cell(character.to_string()));
            if wide == 2 {
                // The right half of a wide character: written by the left one.
                self.put_cell(column + used + 1, row, cell(String::new()));
            }
            used += wide;
        }
        if !fits && width > 0 {
            let style = line.spans.last().map(|span| span.style).unwrap_or_default();
            self.put(column + used, row, "…", style);
            used += 1;
        }
        used
    }

    /// The escape codes that turn the screen from `previous` into this
    /// buffer: only the cells that differ, each run in place. With no
    /// `previous` (the first frame, or a new size), every cell.
    #[must_use]
    pub fn diff(&self, previous: Option<&Self>) -> String {
        use std::fmt::Write as _;

        let mut out = String::new();
        let mut style = None;
        let mut cursor = None;
        let mut link: Option<&str> = None;
        let changed = self.area.cells().filter_map(|(column, row)| {
            let cell = self.cell(column, row)?;
            let same = previous.and_then(|before| before.cell(column, row)) == Some(cell);
            (!same && !cell.symbol.is_empty()).then_some((column, row, cell))
        });
        for (column, row, cell) in changed {
            if cursor != Some((column, row)) {
                // Rows and columns from 1.
                let _ = write!(out, "\u{1b}[{};{}H", row + 1, column + 1);
            }
            if style != Some(cell.style) {
                out.push_str(&cell.style.sgr());
                style = Some(cell.style);
            }
            if link != cell.link.as_deref() {
                link = cell.link.as_deref();
                // OSC 8: open the link, or close it with an empty one.
                let _ = write!(out, "\u{1b}]8;;{}\u{1b}\\", link.unwrap_or_default());
            }
            out.push_str(&cell.symbol);
            let wide: u16 = cell.symbol.chars().map(char_width).sum();
            cursor = Some((column + wide.max(1), row));
        }
        if link.is_some() {
            out.push_str("\u{1b}]8;;\u{1b}\\");
        }
        if style.is_some() {
            out.push_str("\u{1b}[0m");
        }
        out
    }

    /// The text of each row, styles left out: what a test reads.
    #[must_use]
    pub fn rows(&self) -> Vec<String> {
        let area = self.area;
        (area.top..area.bottom())
            .map(|row| {
                let cells = (area.left..area.right()).filter_map(|column| self.cell(column, row));
                let text: String = cells.map(|cell| cell.symbol.as_str()).collect();
                text.trim_end().to_owned()
            })
            .collect()
    }
}

/// The columns `character` takes: 2 for a wide one, 0 for a mark that joins the last.
fn char_width(character: char) -> u16 {
    use unicode_width::UnicodeWidthChar as _;

    u16::try_from(character.width().unwrap_or(0)).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::Buffer;
    use crate::line::{Line, Span};
    use crate::rect::Rect;
    use crate::style::{Color, Style};

    #[test]
    fn a_line_too_long_ends_with_an_ellipsis() {
        let mut buffer = Buffer::new(Rect::new(0, 0, 8, 1));
        let used = buffer.put_line(0, 0, &Line::from("agent-tunnel"), 8);
        assert_eq!(
            buffer.rows(),
            ["agent-t…"],
            "7 characters and the ellipsis fill 8 columns"
        );
        assert_eq!(
            used, 8,
            "the count of columns takes in the ellipsis, so a caller can place what follows"
        );
    }

    #[test]
    fn the_diff_writes_only_the_cells_that_changed() {
        let mut before = Buffer::new(Rect::new(0, 0, 4, 1));
        before.put_line(0, 0, &Line::from("abcd"), 4);
        let mut after = before.clone();
        after.put(2, 0, "X", Style::new().fg(Color::Rgb(1, 1, 1)));
        let codes = after.diff(Some(&before));
        assert!(
            codes.starts_with("\u{1b}[1;3H"),
            "the cursor goes straight to the changed cell: {codes:?}"
        );
        assert!(
            codes.contains('X') && !codes.contains('a'),
            "an unchanged cell is not written again: {codes:?}"
        );
        assert_eq!(
            after.diff(Some(&after)),
            "",
            "with no change since the last frame, nothing is sent to the terminal"
        );
    }

    #[test]
    fn a_link_opens_before_its_cells_and_closes_after() {
        let mut buffer = Buffer::new(Rect::new(0, 0, 4, 1));
        let link = Line::from(Span::raw("ab").linked("https://x.test/"));
        buffer.put_line(0, 0, &link, 4);
        let codes = buffer.diff(None);
        let opened = codes
            .find("\u{1b}]8;;https://x.test/\u{1b}\\")
            .unwrap_or(usize::MAX);
        let closed = codes.rfind("\u{1b}]8;;\u{1b}\\").unwrap_or(0);
        assert!(
            opened < codes.find('a').unwrap_or(0),
            "OSC 8 opens before the linked text: {codes:?}"
        );
        assert!(
            closed > codes.find('b').unwrap_or(usize::MAX),
            "the text after the link is plain again: {codes:?}"
        );
    }

    #[test]
    fn a_wide_character_takes_2_cells() {
        let mut buffer = Buffer::new(Rect::new(0, 0, 4, 1));
        buffer.put_line(0, 0, &Line::from("日x"), 4);
        assert_eq!(
            buffer.rows(),
            ["日x"],
            "the right half of 日 is an empty cell, then x"
        );
    }
}
