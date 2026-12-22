//! Cargo-style lines, as agent-gossip's `plug` prints them: a bold verb,
//! right-aligned in 12 columns, then the message. Green for done, yellow for
//! skipped. The roster is the product, so it goes to stdout; a warning goes to
//! stderr. Colour only on a terminal, and never with `NO_COLOR`.

fn colored() -> bool {
    use std::io::IsTerminal as _;
    std::io::stdout().is_terminal() && std::env::var_os("NO_COLOR").is_none()
}

fn line(color: u8, verb: &str, message: &str) {
    if colored() {
        println!("\u{1b}[1;{color}m{verb:>12}\u{1b}[0m {message}");
    } else {
        println!("{verb:>12} {message}");
    }
}

/// A done line, green.
pub(crate) fn status(verb: &str, message: &str) {
    line(32, verb, message);
}

/// A skipped or out-of-date line, yellow.
pub(crate) fn status_warn(verb: &str, message: &str) {
    line(33, verb, message);
}

/// `warning: message`, on stderr.
pub(crate) fn warn(message: &str) {
    use std::io::IsTerminal as _;
    if std::io::stderr().is_terminal() && std::env::var_os("NO_COLOR").is_none() {
        eprintln!("\u{1b}[1;33mwarning\u{1b}[0m: {message}");
    } else {
        eprintln!("warning: {message}");
    }
}

/// `path` with the home folder as `~`.
pub(crate) fn home_path(path: &std::path::Path) -> String {
    match std::env::var_os("HOME") {
        Some(home) if !home.is_empty() => match path.strip_prefix(&home) {
            Ok(rest) => format!("~/{}", rest.display()),
            Err(_) => path.display().to_string(),
        },
        _ => path.display().to_string(),
    }
}
