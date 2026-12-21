//! Scripts are TypeScript, run with Bun, as in agent-gossip: a tracked file
//! with a shell, Python or JavaScript extension fails, and so does a file of
//! any name whose first line is a shebang for one of those interpreters.

use std::fmt::Write as _;
use std::path::Path;

use xshell::Shell;

use crate::TaskOutcome;
use crate::naming::tracked_files;
use crate::util::repo_root;

const EXTENSIONS: &[&str] = &[
    "sh", "bash", "zsh", "ksh", "dash", "fish", "py", "js", "mjs", "cjs",
];

/// Trees that hold no script of the repo's. The sample site is a web page:
/// its `app.js` runs in the viewer's browser, and the tests serve it.
const EXEMPT: &[&str] = &["fixtures/site/"];

pub(crate) fn run(sh: &Shell) -> TaskOutcome {
    let _guard = sh.push_dir(repo_root());
    let mut offenders = Vec::new();
    for file in tracked_files(sh)?
        .iter()
        .filter(|file| !EXEMPT.iter().any(|tree| file.starts_with(tree)))
    {
        if has_script_extension(file) {
            offenders.push(format!("{file} (extension)"));
        } else if sh.read_file(file).is_ok_and(|text| {
            text.lines()
                .next()
                .and_then(interpreter_of)
                .is_some_and(is_script_interpreter)
        }) {
            offenders.push(format!("{file} (shebang)"));
        }
    }
    if offenders.is_empty() {
        return Ok(());
    }
    let mut report = format!(
        "{} files are shell, Python or JavaScript scripts. Write them in TypeScript, and run them with Bun:\n",
        offenders.len()
    );
    for offender in &offenders {
        let _ = write!(report, "\n  {offender}");
    }
    Err(report.into())
}

fn has_script_extension(file: &str) -> bool {
    Path::new(file)
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| EXTENSIONS.contains(&extension))
}

fn is_script_interpreter(name: &str) -> bool {
    matches!(
        name,
        "sh" | "bash" | "zsh" | "ksh" | "dash" | "fish" | "node" | "nodejs" | "deno"
    ) || name.strip_prefix("python").is_some_and(|version| {
        version
            .chars()
            .all(|char| char.is_ascii_digit() || char == '.')
    })
}

/// The interpreter a shebang line names: `#!/usr/bin/env -S bash -e` and
/// `#!/usr/local/bin/bash` both give `bash`. Words after `env` that are flags
/// or `NAME=value` belong to `env`.
fn interpreter_of(first_line: &str) -> Option<&str> {
    let mut words = first_line.strip_prefix("#!")?.split_whitespace();
    let base = |word: &str| word.rsplit('/').next().unwrap_or(word).to_owned();
    let command = words.next()?;
    let name = if base(command) == "env" {
        words.find(|word| !word.starts_with('-') && !word.contains('='))?
    } else {
        command
    };
    Some(name.rsplit('/').next().unwrap_or(name))
}

#[cfg(test)]
mod tests {
    use super::{has_script_extension, interpreter_of, is_script_interpreter};

    #[test]
    fn a_shebang_names_its_interpreter() {
        assert_eq!(interpreter_of("#!/usr/bin/env bun"), Some("bun"));
        assert_eq!(interpreter_of("#!/usr/bin/env -S bash -e"), Some("bash"));
        assert_eq!(
            interpreter_of("#!/usr/bin/env FOO=1 python3"),
            Some("python3")
        );
        assert_eq!(interpreter_of("#!/usr/local/bin/zsh"), Some("zsh"));
        assert_eq!(interpreter_of("// no shebang"), None);
    }

    #[test]
    fn only_shell_python_and_javascript_are_refused() {
        for name in ["sh", "bash", "python", "python3.12", "node", "deno"] {
            assert!(is_script_interpreter(name), "{name}");
        }
        for name in ["bun", "pythonic", "ruby"] {
            assert!(!is_script_interpreter(name), "{name}");
        }
        assert!(has_script_extension("scripts/run.sh"));
        assert!(has_script_extension("web/app.mjs"));
        assert!(!has_script_extension("scripts/dev.ts"));
    }
}
