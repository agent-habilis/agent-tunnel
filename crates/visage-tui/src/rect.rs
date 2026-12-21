//! A rectangle of cells on the screen.

/// A rectangle of cells: its top-left corner and its size, in columns and rows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
#[non_exhaustive]
pub struct Rect {
    /// The column of its left edge.
    pub left: u16,
    /// The row of its top edge.
    pub top: u16,
    /// Columns.
    pub width: u16,
    /// Rows.
    pub height: u16,
}

impl Rect {
    /// The rectangle with its top-left corner at (`left`, `top`), `width` by `height`.
    #[must_use]
    pub fn new(left: u16, top: u16, width: u16, height: u16) -> Self {
        Self {
            left,
            top,
            width,
            height,
        }
    }

    /// The column just past its right edge.
    #[must_use]
    pub fn right(self) -> u16 {
        self.left.saturating_add(self.width)
    }

    /// The row just past its bottom edge.
    #[must_use]
    pub fn bottom(self) -> u16 {
        self.top.saturating_add(self.height)
    }

    /// Each cell, row by row, as (column, row).
    pub fn cells(self) -> impl Iterator<Item = (u16, u16)> {
        (self.top..self.bottom())
            .flat_map(move |row| (self.left..self.right()).map(move |column| (column, row)))
    }

    /// Whether it holds no cell.
    #[must_use]
    pub fn is_empty(self) -> bool {
        self.width == 0 || self.height == 0
    }

    /// The same rectangle less `margin` cells on each side.
    #[must_use]
    pub fn inset(self, margin: u16) -> Self {
        let twice = margin.saturating_mul(2);
        Self {
            left: self.left.saturating_add(margin),
            top: self.top.saturating_add(margin),
            width: self.width.saturating_sub(twice),
            height: self.height.saturating_sub(twice),
        }
    }

    /// The same rectangle less `columns` on the left and the right.
    #[must_use]
    pub fn inset_x(self, columns: u16) -> Self {
        Self {
            left: self.left.saturating_add(columns),
            width: self.width.saturating_sub(columns.saturating_mul(2)),
            ..self
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Rect;

    #[test]
    fn an_inset_never_goes_below_zero() {
        assert_eq!(
            Rect::new(0, 0, 3, 3).inset(2),
            Rect::new(2, 2, 0, 0),
            "a margin wider than the rectangle leaves an empty one, not an overflow"
        );
        assert!(
            Rect::new(1, 1, 0, 5).is_empty(),
            "no columns is empty whatever the rows"
        );
    }
}
