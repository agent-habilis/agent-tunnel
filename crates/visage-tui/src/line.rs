//! Styled text: a [`Line`] of [`Span`]s.

use unicode_width::{UnicodeWidthChar as _, UnicodeWidthStr as _};

use crate::style::Style;

/// A run of text in 1 style.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
#[non_exhaustive]
pub struct Span {
    /// The text, with no line break.
    pub text: String,
    /// How it is drawn.
    pub style: Style,
    /// The URL it links to, as an OSC 8 hyperlink: a click opens it in the
    /// terminals that know them, and the others show the text.
    pub link: Option<String>,
}

impl Span {
    /// `text` in the terminal's own style.
    #[must_use]
    pub fn raw(text: &str) -> Self {
        Self::styled(text, Style::new())
    }

    /// `text` in `style`.
    #[must_use]
    pub fn styled(text: &str, style: Style) -> Self {
        Self {
            text: text.to_owned(),
            style,
            link: None,
        }
    }

    /// This span, linked to `url`.
    #[must_use]
    pub fn linked(self, url: &str) -> Self {
        Self {
            link: Some(url.to_owned()),
            ..self
        }
    }

    /// Its width in columns: a wide character takes 2.
    #[must_use]
    pub fn width(&self) -> usize {
        self.text.width()
    }
}

/// 1 line of text, in spans of their own style.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
#[non_exhaustive]
pub struct Line {
    /// The spans, left to right.
    pub spans: Vec<Span>,
}

impl Line {
    /// A line of `spans`.
    #[must_use]
    pub fn new(spans: impl IntoIterator<Item = Span>) -> Self {
        Self {
            spans: spans.into_iter().collect(),
        }
    }

    /// Its width in columns.
    #[must_use]
    pub fn width(&self) -> usize {
        self.spans.iter().map(Span::width).sum()
    }

    /// This line in rows of at most `width` columns, each row as full as it
    /// goes, as a long URL needs. A space at a break is left out.
    #[must_use]
    pub fn wrap(&self, width: u16) -> Vec<Self> {
        let limit = usize::from(width.max(1));
        let mut rows = vec![Vec::new()];
        let mut used = 0;
        let characters = self
            .spans
            .iter()
            .flat_map(|span| span.text.chars().map(move |character| (character, span)));
        for (character, span) in characters {
            let wide = character.width().unwrap_or(0);
            let breaks = used + wide > limit;
            if breaks {
                rows.push(Vec::new());
                used = 0;
            }
            // A space at a break would start the next row: left out.
            if breaks && character == ' ' {
                continue;
            }
            let last = rows.len() - 1;
            push_char(&mut rows[last], span, character);
            used += wide;
        }
        rows.into_iter().map(|spans| Self { spans }).collect()
    }
}

/// Add `character` to the last span of `spans` when it is from `from`, else
/// a new span of `from`'s style and link.
fn push_char(spans: &mut Vec<Span>, from: &Span, character: char) {
    match spans.last_mut() {
        Some(last) if last.style == from.style && last.link == from.link => {
            last.text.push(character);
        }
        Some(_) | None => spans.push(Span {
            text: character.to_string(),
            style: from.style,
            link: from.link.clone(),
        }),
    }
}

impl From<&str> for Line {
    fn from(text: &str) -> Self {
        Self::new([Span::raw(text)])
    }
}

impl From<String> for Line {
    fn from(text: String) -> Self {
        Self::new([Span::raw(&text)])
    }
}

impl From<Span> for Line {
    fn from(span: Span) -> Self {
        Self::new([span])
    }
}

#[cfg(test)]
mod tests {
    use super::{Line, Span};

    #[test]
    fn a_long_line_wraps_into_rows_that_fit() {
        let url = Line::from("https://example.net/share/abcdefghij/");
        let text =
            |row: &Line| -> String { row.spans.iter().map(|span| span.text.as_str()).collect() };
        let rows: Vec<String> = url.wrap(12).iter().map(text).collect();
        assert_eq!(
            rows,
            ["https://exam", "ple.net/shar", "e/abcdefghij", "/"],
            "a URL breaks where each row is full"
        );
        assert_eq!(
            Line::from("ab cd").wrap(3).len(),
            2,
            "the space at a break is left out, not carried to the next row"
        );
    }

    #[test]
    fn a_wide_character_counts_2_columns() {
        let line = Line::new([Span::raw("café "), Span::raw("日本")]);
        assert_eq!(line.width(), 9, "é is 1 column, each CJK character 2");
    }
}
