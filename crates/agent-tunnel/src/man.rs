//! `agent-tunnel man`: the manual, in the binary, so that an agent reads it
//! with no checkout and no network.

use std::io::{self, Write as _};

const MANUAL: &str = include_str!("../../../docs/manual.txt");

/// Print the manual. A reader that goes away, as `head` does, is no error.
pub(crate) fn print() -> io::Result<()> {
    let mut stdout = io::stdout().lock();
    match stdout
        .write_all(MANUAL.as_bytes())
        .and_then(|()| stdout.flush())
    {
        Err(error) if error.kind() != io::ErrorKind::BrokenPipe => Err(error),
        Ok(()) | Err(_) => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use clap::{Command, CommandFactory as _};

    use super::MANUAL;
    use crate::Cli;

    /// The lines under the first heading that starts with `name`, indented by
    /// `indent` spaces, to the next line that is not deeper.
    fn under(text: &str, indent: usize, name: &str) -> Option<String> {
        let deeper = |line: &&str| line.trim().is_empty() || depth(line) > indent;
        let mut lines = text.lines();
        lines.find(|line| depth(line) == indent && starts_with_words(line, name))?;
        let body: Vec<&str> = lines.take_while(deeper).collect();
        Some(body.join("\n"))
    }

    fn depth(line: &str) -> usize {
        line.len() - line.trim_start().len()
    }

    fn starts_with_words(line: &str, words: &str) -> bool {
        let mut line = line.split_whitespace();
        words
            .split_whitespace()
            .all(|word| line.next() == Some(word))
    }

    fn section(name: &str) -> String {
        under(MANUAL, 0, name).unwrap_or_else(|| panic!("the manual has no {name}"))
    }

    /// Every command that does something, with its path: `pipe send`.
    fn leaves(command: &Command, path: &str) -> Vec<(String, Command)> {
        let mut found = Vec::new();
        for sub in command.get_subcommands() {
            let path = format!("{path} {}", sub.get_name());
            if sub.has_subcommands() {
                found.extend(leaves(sub, &path));
            } else {
                found.push((path, sub.clone()));
            }
        }
        found
    }

    /// The entry of a command, with the options that it shares.
    fn entry(name: &str) -> String {
        let mut entry = under(&section("COMMANDS"), 7, name)
            .unwrap_or_else(|| panic!("COMMANDS has no entry for `{name}`"));
        for shared in ["SHARE OPTIONS", "PIPE OPTIONS"] {
            if entry.contains(shared) {
                entry.push_str(&section(shared));
            }
        }
        entry
    }

    fn check_flags(name: &str, command: &Command) {
        let entry = entry(name);
        for flag in command.get_arguments().filter_map(|arg| arg.get_long()) {
            let flag = format!("--{flag}");
            assert!(
                entry.lines().any(|line| starts_with_words(line, &flag)),
                "the entry of `{name}` does not describe {flag}"
            );
        }
    }

    #[test]
    fn the_manual_has_every_command_and_flag() {
        let commands = leaves(&Cli::command(), "");
        assert!(commands.len() > 4, "the walk finds the commands");
        for (name, command) in commands {
            check_flags(name.trim(), &command);
        }
    }

    #[test]
    fn the_manual_fits_a_terminal() {
        for line in MANUAL.lines() {
            assert!(line.chars().count() <= 80, "over 80 columns: {line}");
        }
    }
}
