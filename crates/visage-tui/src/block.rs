//! A card: a rounded border with a title, around 1 view.

use crate::line::Line;
use crate::style::{Color, Style};
use crate::view::View;

/// A rounded border around `child`, with a title on its top-left edge and a
/// badge on its top-right edge, as the cards of the web dashboard.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Block {
    pub(crate) title: Option<Line>,
    pub(crate) badge: Option<Line>,
    pub(crate) border: Style,
    pub(crate) padding: u16,
    pub(crate) child: View,
}

impl Block {
    /// A card around `child`, with 2 columns of padding inside its border.
    #[must_use]
    pub fn new(child: View) -> Self {
        Self {
            title: None,
            badge: None,
            border: Style::new().fg(Color::FAINT),
            padding: 2,
            child,
        }
    }

    /// This card with `title` on its top-left edge.
    #[must_use]
    pub fn title(self, title: Line) -> Self {
        Self {
            title: Some(title),
            ..self
        }
    }

    /// This card with `badge` on its top-right edge.
    #[must_use]
    pub fn badge(self, badge: Line) -> Self {
        Self {
            badge: Some(badge),
            ..self
        }
    }

    /// This card with its border in `style`.
    #[must_use]
    pub fn border(self, style: Style) -> Self {
        Self {
            border: style,
            ..self
        }
    }

    /// This card with `columns` of padding inside its border, left and right.
    #[must_use]
    pub fn padding(self, columns: u16) -> Self {
        Self {
            padding: columns,
            ..self
        }
    }
}
