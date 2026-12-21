//! The colour and weight of a cell, written as SGR escape codes.

/// A colour of the terminal.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
#[non_exhaustive]
pub enum Color {
    /// The terminal's own colour.
    #[default]
    Reset,
    /// 24-bit colour.
    Rgb(u8, u8, u8),
}

impl Color {
    /// visage's accent on its dark palette (system blue).
    pub const BLUE: Self = Self::Rgb(0, 145, 255);
    /// Connected and running (system green).
    pub const GREEN: Self = Self::Rgb(48, 209, 88);
    /// Waiting (system yellow).
    pub const YELLOW: Self = Self::Rgb(255, 214, 0);
    /// Failed (system red).
    pub const RED: Self = Self::Rgb(255, 66, 69);
    /// The second level of text: labels and units.
    pub const QUIET: Self = Self::Rgb(152, 152, 159);
    /// The third level: the lines of a card, a hint.
    pub const FAINT: Self = Self::Rgb(84, 84, 88);
    /// Primary text.
    pub const LABEL: Self = Self::Rgb(255, 255, 255);
}

/// How a cell is drawn: its colours and its weight.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
#[non_exhaustive]
pub struct Style {
    /// The text colour.
    pub fg: Color,
    /// The background colour.
    pub bg: Color,
    /// Bold text.
    pub bold: bool,
}

impl Style {
    /// The terminal's own style.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// This style with the text in `color`.
    #[must_use]
    pub fn fg(self, color: Color) -> Self {
        Self { fg: color, ..self }
    }

    /// This style on a background of `color`.
    #[must_use]
    pub fn bg(self, color: Color) -> Self {
        Self { bg: color, ..self }
    }

    /// This style, bold.
    #[must_use]
    pub fn bold(self) -> Self {
        Self { bold: true, ..self }
    }

    /// The SGR sequence that sets this style from a reset, as `ESC [ ... m`.
    pub(crate) fn sgr(self) -> String {
        use std::fmt::Write as _;

        let mut codes = String::from("0");
        if self.bold {
            codes.push_str(";1");
        }
        if let Color::Rgb(red, green, blue) = self.fg {
            let _ = write!(codes, ";38;2;{red};{green};{blue}");
        }
        if let Color::Rgb(red, green, blue) = self.bg {
            let _ = write!(codes, ";48;2;{red};{green};{blue}");
        }
        format!("\u{1b}[{codes}m")
    }
}

#[cfg(test)]
mod tests {
    use super::{Color, Style};

    #[test]
    fn a_style_sets_every_part_from_a_reset() {
        assert_eq!(
            Style::new().sgr(),
            "\u{1b}[0m",
            "the default style is a reset alone"
        );
        assert_eq!(
            Style::new().fg(Color::Rgb(1, 2, 3)).bold().sgr(),
            "\u{1b}[0;1;38;2;1;2;3m",
            "bold and a 24-bit colour follow the reset, so no earlier style leaks in"
        );
    }
}
