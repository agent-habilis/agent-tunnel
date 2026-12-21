//! A component: a coroutine that yields a view each time it is resumed.

use std::fmt;
use std::ops::{Coroutine, CoroutineState};
use std::pin::Pin;

use crate::view::View;

/// A visage component in Rust: a coroutine, as a visage component is a generator.
///
/// The code before its first `yield` is its setup, and runs once;
/// each [`render`](Self::render) resumes it to its next `yield`, the view of
/// now. It keeps its own state between frames in its locals.
///
/// ```ignore
/// let mut clock = Component::new(#[coroutine] move || {
///     let started = Instant::now(); // setup: once
///     loop {
///         yield View::text([Line::from(format!("{:?}", started.elapsed()))]);
///     }
/// });
/// ```
pub struct Component {
    routine: Pin<Box<dyn Coroutine<(), Yield = View, Return = ()>>>,
    /// The last view, shown again once the coroutine has returned.
    last: View,
    done: bool,
}

impl Component {
    /// A component that runs `routine`.
    #[must_use]
    pub fn new<R>(routine: R) -> Self
    where
        R: Coroutine<(), Yield = View, Return = ()> + 'static,
    {
        Self {
            routine: Box::pin(routine),
            last: View::Empty,
            done: false,
        }
    }

    /// The view of now: the coroutine runs to its next `yield`. A coroutine
    /// that returned keeps showing its last view.
    pub fn render(&mut self) -> View {
        if !self.done {
            match self.routine.as_mut().resume(()) {
                CoroutineState::Yielded(view) => self.last = view,
                CoroutineState::Complete(()) => self.done = true,
            }
        }
        self.last.clone()
    }
}

impl fmt::Debug for Component {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("Component")
            .field("done", &self.done)
            .finish_non_exhaustive()
    }
}

#[cfg(test)]
mod tests {
    use super::Component;
    use crate::line::Line;
    use crate::view::View;

    #[test]
    fn setup_runs_once_and_each_render_resumes_the_loop() {
        let mut setups = 0;
        let mut counter = Component::new(
            #[coroutine]
            move || {
                setups += 1;
                let mut frame = 0;
                loop {
                    frame += 1;
                    yield View::text([Line::from(format!("{setups}:{frame}"))]);
                }
            },
        );
        let texts: Vec<View> = (0..3).map(|_| counter.render()).collect();
        assert_eq!(
            texts,
            ["1:1", "1:2", "1:3"].map(|text| View::text([Line::from(text)])),
            "1 setup, and the loop's own state carries from frame to frame"
        );
    }

    #[test]
    fn a_component_that_returns_keeps_its_last_view() {
        let mut once = Component::new(
            #[coroutine]
            || {
                yield View::text([Line::from("only")]);
            },
        );
        let first = once.render();
        assert_eq!(
            once.render(),
            first,
            "after it returns, the last view stays on screen"
        );
    }
}
