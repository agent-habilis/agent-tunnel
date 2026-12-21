//! What a component yields: a tree of text, cards and stacks, laid out and
//! drawn into a [`Buffer`].

use crate::block::Block;
use crate::buffer::Buffer;
use crate::layout::{Constraint, Direction, Layout};
use crate::line::Line;
use crate::rect::Rect;

/// A tree of views, as a component yields it.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
#[non_exhaustive]
pub enum View {
    /// Nothing: takes no room.
    #[default]
    Empty,
    /// Lines of text, top to bottom; a line too long ends with `…`.
    Text(Vec<Line>),
    /// Lines of text that wrap: a line too long goes on in the next row.
    Wrapped(Vec<Line>),
    /// A card around a view.
    Block(Box<Block>),
    /// Views side by side or one under another, each with its constraint.
    Stack {
        /// Along which axis, and the gap between views.
        direction: Direction,
        /// Cells between 2 views.
        gap: u16,
        /// The views, each with the size it asks for.
        children: Vec<(Constraint, View)>,
    },
}

impl View {
    /// Lines of text.
    #[must_use]
    pub fn text(lines: impl IntoIterator<Item = Line>) -> Self {
        Self::Text(lines.into_iter().collect())
    }

    /// Lines of text that wrap to the width.
    #[must_use]
    pub fn wrapped(lines: impl IntoIterator<Item = Line>) -> Self {
        Self::Wrapped(lines.into_iter().collect())
    }

    /// A card.
    #[must_use]
    pub fn block(block: Block) -> Self {
        Self::Block(Box::new(block))
    }

    /// Views one under another, `gap` rows apart.
    #[must_use]
    pub fn column(gap: u16, children: impl IntoIterator<Item = (Constraint, Self)>) -> Self {
        Self::stack(Direction::Vertical, gap, children)
    }

    /// Views side by side, `gap` columns apart.
    #[must_use]
    pub fn row(gap: u16, children: impl IntoIterator<Item = (Constraint, Self)>) -> Self {
        Self::stack(Direction::Horizontal, gap, children)
    }

    fn stack(
        direction: Direction,
        gap: u16,
        children: impl IntoIterator<Item = (Constraint, Self)>,
    ) -> Self {
        Self::Stack {
            direction,
            gap,
            children: children.into_iter().collect(),
        }
    }

    /// The rows it takes when it is `width` columns wide.
    #[must_use]
    pub fn height(&self, width: u16) -> u16 {
        match self {
            Self::Empty => 0,
            Self::Text(lines) => u16::try_from(lines.len()).unwrap_or(u16::MAX),
            Self::Wrapped(lines) => {
                let wrapped = lines.iter().map(|line| line.wrap(width).len());
                let rows: usize = wrapped.sum();
                u16::try_from(rows).unwrap_or(u16::MAX)
            }
            Self::Block(block) => block
                .child
                .height(width.saturating_sub(2 + 2 * block.padding))
                .saturating_add(2),
            Self::Stack {
                direction: Direction::Vertical,
                gap,
                children,
            } => {
                let gaps = gap.saturating_mul(
                    u16::try_from(children.len().saturating_sub(1)).unwrap_or(u16::MAX),
                );
                children
                    .iter()
                    .map(|(constraint, child)| match *constraint {
                        Constraint::Length(rows) | Constraint::Min(rows) => {
                            rows.max(child.height(width))
                        }
                        Constraint::Percentage(_) | Constraint::Fill(_) | Constraint::Fit => {
                            child.height(width)
                        }
                    })
                    .fold(gaps, u16::saturating_add)
            }
            Self::Stack {
                direction: Direction::Horizontal,
                children,
                ..
            } => {
                let heights = children.iter().map(|(_, child)| child.height(width));
                heights.max().unwrap_or(0)
            }
        }
    }

    /// The columns it takes at most: its longest line, and a card's border.
    #[must_use]
    pub fn width(&self) -> u16 {
        match self {
            Self::Empty => 0,
            Self::Text(lines) | Self::Wrapped(lines) => {
                let longest = lines.iter().map(Line::width).max().unwrap_or(0);
                u16::try_from(longest).unwrap_or(u16::MAX)
            }
            Self::Block(block) => block.child.width().saturating_add(2 + 2 * block.padding),
            Self::Stack {
                direction,
                gap,
                children,
            } => {
                let widths = children.iter().map(|(_, child)| child.width());
                match direction {
                    Direction::Vertical => widths.max().unwrap_or(0),
                    Direction::Horizontal => {
                        let gaps = gap.saturating_mul(
                            u16::try_from(children.len().saturating_sub(1)).unwrap_or(u16::MAX),
                        );
                        widths.fold(gaps, u16::saturating_add)
                    }
                }
            }
        }
    }

    /// Draw it into `buffer` within `area`.
    pub fn render(&self, area: Rect, buffer: &mut Buffer) {
        if area.is_empty() {
            return;
        }
        match self {
            Self::Empty => {}
            Self::Text(lines) => {
                for (line, row) in lines.iter().zip(area.top..area.bottom()) {
                    buffer.put_line(area.left, row, line, area.width);
                }
            }
            Self::Wrapped(lines) => {
                let rows = lines.iter().flat_map(|line| line.wrap(area.width));
                for (line, row) in rows.zip(area.top..area.bottom()) {
                    buffer.put_line(area.left, row, &line, area.width);
                }
            }
            Self::Block(block) => render_block(block, area, buffer),
            Self::Stack {
                direction,
                gap,
                children,
            } => {
                // A `Fit` part asks for its own size, known only here.
                let constraints = children.iter().map(|(constraint, child)| match constraint {
                    Constraint::Fit => Constraint::Length(match direction {
                        Direction::Vertical => child.height(area.width),
                        Direction::Horizontal => child.width(),
                    }),
                    Constraint::Length(_)
                    | Constraint::Percentage(_)
                    | Constraint::Min(_)
                    | Constraint::Fill(_) => *constraint,
                });
                let parts = Layout::new(*direction, constraints).gap(*gap).split(area);
                for ((_, child), part) in children.iter().zip(parts) {
                    child.render(part, buffer);
                }
            }
        }
    }
}

/// A rounded border, the title on the top edge after 1 rule, the badge
/// before the last, and the child inside the padding.
fn render_block(block: &Block, area: Rect, buffer: &mut Buffer) {
    let right = area.right() - 1;
    let bottom = area.bottom() - 1;
    for column in area.left + 1..right {
        buffer.put(column, area.top, "─", block.border);
        buffer.put(column, bottom, "─", block.border);
    }
    for row in area.top + 1..bottom {
        buffer.put(area.left, row, "│", block.border);
        buffer.put(right, row, "│", block.border);
    }
    buffer.put(area.left, area.top, "╭", block.border);
    buffer.put(right, area.top, "╮", block.border);
    buffer.put(area.left, bottom, "╰", block.border);
    buffer.put(right, bottom, "╯", block.border);
    let edge = area.width.saturating_sub(4);
    let mut used = 0;
    if let Some(title) = &block.title {
        used = buffer.put_line(area.left + 2, area.top, &padded(title), edge);
    }
    if let Some(badge) = &block.badge {
        let width = u16::try_from(badge.width())
            .unwrap_or(u16::MAX)
            .saturating_add(2);
        // Only where it does not cover the title.
        if width + used < edge {
            buffer.put_line(right - 1 - width, area.top, &padded(badge), width);
        }
    }
    let inner = Rect::new(
        area.left + 1,
        area.top + 1,
        area.width.saturating_sub(2),
        area.height.saturating_sub(2),
    )
    .inset_x(block.padding);
    block.child.render(inner, buffer);
}

/// `line` with a space on each side, so it sits apart from the rule.
fn padded(line: &Line) -> Line {
    let mut spans = line.spans.clone();
    spans.insert(0, crate::line::Span::raw(" "));
    spans.push(crate::line::Span::raw(" "));
    Line::new(spans)
}

#[cfg(test)]
mod tests {
    use super::View;
    use crate::block::Block;
    use crate::buffer::Buffer;
    use crate::layout::Constraint;
    use crate::line::Line;
    use crate::rect::Rect;

    fn draw(view: &View, width: u16, height: u16) -> Vec<String> {
        let mut buffer = Buffer::new(Rect::new(0, 0, width, height));
        view.render(buffer.area(), &mut buffer);
        buffer.rows()
    }

    #[test]
    fn a_card_draws_its_border_title_and_badge_around_its_text() {
        let card = View::block(
            Block::new(View::text([Line::from("12 viewers")]))
                .title(Line::from("Status"))
                .badge(Line::from("live")),
        );
        assert_eq!(
            draw(&card, 24, 3),
            [
                "╭─ Status ────── live ─╮",
                "│  12 viewers          │",
                "╰──────────────────────╯"
            ],
            "the title after 1 rule, the badge before the last, the text inside 2 columns of padding"
        );
    }

    #[test]
    fn wrapped_text_takes_the_rows_it_needs() {
        let link = View::wrapped([Line::from("abcdefghij")]);
        assert_eq!(link.height(4), 3, "10 columns in rows of 4: 3 rows");
        assert_eq!(
            draw(&link, 4, 3),
            ["abcd", "efgh", "ij"],
            "each row as full as it goes"
        );
    }

    #[test]
    fn fit_takes_the_rows_of_the_view_and_fill_the_rest() {
        let page = View::column(
            0,
            [
                (
                    Constraint::Fit,
                    View::text([Line::from("a"), Line::from("b")]),
                ),
                (Constraint::Fill(1), View::text([Line::from("c")])),
                (Constraint::Length(1), View::text([Line::from("z")])),
            ],
        );
        assert_eq!(
            draw(&page, 3, 6),
            ["a", "b", "c", "", "", "z"],
            "2 rows fit, 1 at the bottom, the fill between"
        );
    }
}
