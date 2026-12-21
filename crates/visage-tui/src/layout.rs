//! Splitting an area by constraints, as ratatui's `Layout` does.

use crate::rect::Rect;

/// The axis that a [`Layout`] splits along.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum Direction {
    /// Top to bottom: each part is a band of rows.
    Vertical,
    /// Left to right: each part is a band of columns.
    Horizontal,
}

/// The size a part asks for, along the layout's axis.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum Constraint {
    /// Exactly this many cells.
    Length(u16),
    /// This share of the whole, in percent.
    Percentage(u16),
    /// At least this many cells, and a share of what is left when no part fills.
    Min(u16),
    /// A share of what is left, by weight.
    Fill(u16),
    /// The part's own size: its rows in a column, its columns in a row. A
    /// [`View`](crate::View) resolves it before the split, which reads it as 0.
    Fit,
}

/// How to split an area: an axis, a gap between parts, and 1 constraint per part.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Layout {
    direction: Direction,
    gap: u16,
    constraints: Vec<Constraint>,
}

impl Layout {
    /// A layout of `constraints` along `direction`.
    #[must_use]
    pub fn new(direction: Direction, constraints: impl IntoIterator<Item = Constraint>) -> Self {
        Self {
            direction,
            gap: 0,
            constraints: constraints.into_iter().collect(),
        }
    }

    /// This layout with `gap` cells between parts.
    #[must_use]
    pub fn gap(self, gap: u16) -> Self {
        Self { gap, ..self }
    }

    /// The part of `area` for each constraint, in order. Fixed sizes come
    /// first; what is left goes to the `Fill` parts by weight, or, with none,
    /// to the `Min` parts alike. Parts that do not fit get what remains, down
    /// to nothing.
    #[must_use]
    pub fn split(&self, area: Rect) -> Vec<Rect> {
        let total = match self.direction {
            Direction::Vertical => area.height,
            Direction::Horizontal => area.width,
        };
        let count = u16::try_from(self.constraints.len()).unwrap_or(u16::MAX);
        let gaps = self.gap.saturating_mul(count.saturating_sub(1));
        let room = total.saturating_sub(gaps);
        let mut sizes: Vec<u16> = self
            .constraints
            .iter()
            .map(|constraint| match *constraint {
                Constraint::Length(cells) | Constraint::Min(cells) => cells,
                Constraint::Percentage(percent) => {
                    u16::try_from(u32::from(room) * u32::from(percent.min(100)) / 100)
                        .unwrap_or(room)
                }
                Constraint::Fill(_) | Constraint::Fit => 0,
            })
            .collect();
        let fixed: u16 = sizes
            .iter()
            .fold(0_u16, |sum, size| sum.saturating_add(*size));
        let spare = room.saturating_sub(fixed);
        let weight = |constraint: &Constraint| match *constraint {
            Constraint::Fill(weight) => weight.max(1),
            Constraint::Length(_)
            | Constraint::Percentage(_)
            | Constraint::Min(_)
            | Constraint::Fit => 0,
        };
        let fill_weights: u16 = self.constraints.iter().map(weight).sum();
        if fill_weights > 0 {
            share(
                &mut sizes,
                &self.constraints,
                spare,
                |constraint| weight(constraint),
                fill_weights,
            );
        } else {
            let is_min =
                |constraint: &Constraint| u16::from(matches!(constraint, Constraint::Min(_)));
            let mins: u16 = self.constraints.iter().map(is_min).sum();
            if mins > 0 {
                share(&mut sizes, &self.constraints, spare, is_min, mins);
            }
        }
        self.place(area, &sizes)
    }

    /// The rectangles of `sizes` along the axis, clipped to `area`.
    fn place(&self, area: Rect, sizes: &[u16]) -> Vec<Rect> {
        let (start, end) = match self.direction {
            Direction::Vertical => (area.top, area.bottom()),
            Direction::Horizontal => (area.left, area.right()),
        };
        let mut at = start;
        sizes
            .iter()
            .map(|size| {
                let from = at.min(end);
                let to = at.saturating_add(*size).min(end);
                at = to.saturating_add(self.gap);
                match self.direction {
                    Direction::Vertical => Rect::new(area.left, from, area.width, to - from),
                    Direction::Horizontal => Rect::new(from, area.top, to - from, area.height),
                }
            })
            .collect()
    }
}

/// Add `spare` to the parts whose `weight` is not 0, by weight, the
/// remainder to the first of them.
fn share(
    sizes: &mut [u16],
    constraints: &[Constraint],
    spare: u16,
    weight: impl Fn(&Constraint) -> u16,
    total: u16,
) {
    let mut given = 0_u16;
    let mut first = None;
    for (index, constraint) in constraints.iter().enumerate() {
        let part = weight(constraint);
        if part == 0 {
            continue;
        }
        first.get_or_insert(index);
        let add = u16::try_from(u32::from(spare) * u32::from(part) / u32::from(total)).unwrap_or(0);
        sizes[index] = sizes[index].saturating_add(add);
        given = given.saturating_add(add);
    }
    if let Some(index) = first {
        sizes[index] = sizes[index].saturating_add(spare.saturating_sub(given));
    }
}

#[cfg(test)]
mod tests {
    use super::{Constraint, Direction, Layout};
    use crate::rect::Rect;

    #[test]
    fn fixed_parts_first_then_fill_takes_the_rest() {
        let parts = Layout::new(
            Direction::Vertical,
            [
                Constraint::Length(3),
                Constraint::Fill(1),
                Constraint::Length(1),
            ],
        )
        .gap(1)
        .split(Rect::new(0, 0, 10, 20));
        let heights: Vec<u16> = parts.iter().map(|part| part.height).collect();
        assert_eq!(
            heights,
            [3, 14, 1],
            "20 rows less 2 gaps: 3 and 1 fixed, 14 to the fill"
        );
        assert_eq!(parts[2].top, 19, "the last part ends at the bottom row");
    }

    #[test]
    fn fill_weights_share_the_rest() {
        let parts = Layout::new(
            Direction::Horizontal,
            [Constraint::Fill(1), Constraint::Fill(2)],
        )
        .split(Rect::new(0, 0, 30, 1));
        let widths: Vec<u16> = parts.iter().map(|part| part.width).collect();
        assert_eq!(
            widths,
            [10, 20],
            "weights 1 and 2 split 30 columns as a third and 2 thirds"
        );
    }

    #[test]
    fn a_part_that_does_not_fit_gets_what_remains() {
        let parts = Layout::new(
            Direction::Vertical,
            [Constraint::Length(8), Constraint::Length(8)],
        )
        .split(Rect::new(0, 0, 4, 10));
        let heights: Vec<u16> = parts.iter().map(|part| part.height).collect();
        assert_eq!(
            heights,
            [8, 2],
            "the second part is cut at the bottom edge, never past it"
        );
    }
}
