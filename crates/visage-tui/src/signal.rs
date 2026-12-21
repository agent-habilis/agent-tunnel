//! A value that components read, and whose writes ask for a new frame.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

/// Bumped by each write to any signal: the loop draws a frame when it moved.
static EPOCH: AtomicU64 = AtomicU64::new(0);

/// The count of signal writes so far. A loop that keeps the last value it
/// drew at knows from a new one that a component has something new to show.
#[must_use]
pub fn epoch() -> u64 {
    EPOCH.load(Ordering::Acquire)
}

/// A value shared between the code that writes it (a task, a callback) and
/// the components that read it, on any thread. A clone is the same signal.
#[derive(Debug, Default)]
pub struct Signal<T> {
    value: Arc<Mutex<T>>,
}

impl<T> Clone for Signal<T> {
    fn clone(&self) -> Self {
        Self {
            value: Arc::clone(&self.value),
        }
    }
}

impl<T: Clone> Signal<T> {
    /// A signal that holds `value`.
    #[must_use]
    pub fn new(value: T) -> Self {
        Self {
            value: Arc::new(Mutex::new(value)),
        }
    }

    /// A copy of the value now.
    ///
    /// # Panics
    ///
    /// If a closure given to [`update`](Self::update) panicked while it held the value.
    #[must_use]
    pub fn get(&self) -> T {
        self.value
            .lock()
            .expect("only a closure given to update can panic while it holds the value")
            .clone()
    }

    /// Set the value, and ask for a frame.
    ///
    /// # Panics
    ///
    /// If a closure given to [`update`](Self::update) panicked while it held the value.
    pub fn set(&self, value: T) {
        *self
            .value
            .lock()
            .expect("only a closure given to update can panic while it holds the value") = value;
        EPOCH.fetch_add(1, Ordering::Release);
    }

    /// Change the value in place, and ask for a frame.
    ///
    /// # Panics
    ///
    /// If a closure given to [`update`](Self::update) panicked while it held the value.
    pub fn update(&self, change: impl FnOnce(&mut T)) {
        change(
            &mut self
                .value
                .lock()
                .expect("only a closure given to update can panic while it holds the value"),
        );
        EPOCH.fetch_add(1, Ordering::Release);
    }
}

#[cfg(test)]
mod tests {
    use super::{Signal, epoch};

    #[test]
    fn a_write_moves_the_epoch_and_a_clone_sees_it() {
        let viewers = Signal::new(0_u32);
        let reader = viewers.clone();
        let before = epoch();
        viewers.set(3);
        viewers.update(|count| *count += 1);
        assert_eq!(reader.get(), 4, "a clone is the same signal");
        assert!(epoch() >= before + 2, "each write asks for a frame");
    }
}
