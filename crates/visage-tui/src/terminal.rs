//! The terminal: the alternate screen, the size, and each frame as the
//! diff from the last.

use std::io::{self, IsTerminal as _, Stdout, Write as _};

use rustix::termios::{self, LocalModes, OptionalActions, Termios};

use crate::buffer::Buffer;
use crate::rect::Rect;
use crate::view::View;

const ENTER: &str = "\u{1b}[?1049h\u{1b}[?25l\u{1b}[2J";
const LEAVE: &str = "\u{1b}[0m\u{1b}[?25h\u{1b}[?1049l";

/// The whole screen, for 1 app.
///
/// It takes the alternate screen buffer, so the shell's scrollback is as it
/// was after, and hides the cursor. Keys are read 1 at a time
/// and not echoed; ctrl-c still stops the program. All is put back on drop.
#[derive(Debug)]
pub struct Terminal {
    out: Stdout,
    previous: Option<Buffer>,
    /// The terminal's modes before, to put back.
    saved: Option<Termios>,
}

impl Terminal {
    /// Take over the screen.
    ///
    /// # Errors
    ///
    /// When the screen cannot be written.
    pub fn enter() -> io::Result<Self> {
        let stdin = io::stdin();
        let saved = if stdin.is_terminal() {
            let before = termios::tcgetattr(&stdin)?;
            let mut keys = before.clone();
            keys.local_modes
                .remove(LocalModes::ECHO | LocalModes::ICANON);
            termios::tcsetattr(&stdin, OptionalActions::Now, &keys)?;
            Some(before)
        } else {
            None
        };
        let mut out = io::stdout();
        out.write_all(ENTER.as_bytes())?;
        out.flush()?;
        Ok(Self {
            out,
            previous: None,
            saved,
        })
    }

    /// The screen's size now, or 80 by 24 where the terminal does not say.
    #[must_use]
    pub fn size(&self) -> Rect {
        // A pty that nobody sized says 0 by 0.
        match termios::tcgetwinsize(&self.out) {
            Ok(size) if size.ws_col > 0 && size.ws_row > 0 => {
                Rect::new(0, 0, size.ws_col, size.ws_row)
            }
            Ok(_) | Err(_) => Rect::new(0, 0, 80, 24),
        }
    }

    /// Draw `view` over the whole screen: only the cells that changed since
    /// the last frame are written. A new size draws every cell.
    ///
    /// # Errors
    ///
    /// When the screen cannot be written.
    pub fn draw(&mut self, view: &View) -> io::Result<()> {
        let area = self.size();
        let mut frame = Buffer::new(area);
        view.render(area, &mut frame);
        let previous = self.previous.take().filter(|before| before.area() == area);
        let mut codes = String::new();
        if previous.is_none() {
            codes.push_str("\u{1b}[2J");
        }
        codes.push_str(&frame.diff(previous.as_ref()));
        self.out.write_all(codes.as_bytes())?;
        self.out.flush()?;
        self.previous = Some(frame);
        Ok(())
    }
}

impl Drop for Terminal {
    fn drop(&mut self) {
        // Best effort: the program is ending, and an error here has no reader.
        let _ = self.out.write_all(LEAVE.as_bytes());
        let _ = self.out.flush();
        if let Some(saved) = &self.saved {
            let _ = termios::tcsetattr(io::stdin(), OptionalActions::Now, saved);
        }
    }
}
