//! visage's view model in a terminal.
//!
//! A component is a coroutine, as a visage component is a generator: the code
//! before its first `yield` is its setup and runs once, and each resume yields
//! the [`View`] of now. [`Signal`]s hold the state a component reads; a write
//! to one tells the loop that a frame is due ([`signal::epoch`]).
//!
//! The drawing borrows from ratatui: a [`View`] is laid out into a [`Buffer`]
//! of styled cells with a [`Layout`] of constraints, and the [`Terminal`]
//! writes only the cells that differ from the last frame.
//!
//! ```ignore
//! let viewers = Signal::new(0_u32);
//! let count = viewers.clone();
//! let mut app = Component::new(#[coroutine] move || loop {
//!     yield View::text(Line::from(format!("{} viewers", count.get())));
//! });
//! terminal.draw(&app.render())?;
//! ```
#![feature(coroutines, coroutine_trait)]

pub mod block;
pub mod buffer;
pub mod component;
pub mod layout;
pub mod line;
pub mod rect;
pub mod signal;
pub mod style;
pub mod terminal;
pub mod view;

pub use block::Block;
pub use buffer::Buffer;
pub use component::Component;
pub use layout::{Constraint, Direction, Layout};
pub use line::{Line, Span};
pub use rect::Rect;
pub use signal::Signal;
pub use style::{Color, Style};
pub use terminal::Terminal;
pub use view::View;
