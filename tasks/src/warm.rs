//! A new checkout that builds no dependency again.

use std::ffi::{OsStr, OsString};
use std::fs;
use std::path::{Path, PathBuf, absolute};

use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::util::{
    WORKSPACES, Workspace, local_crates, lock_alone, output, remove_crates, repo_root,
    target_folder,
};

type Failure = Box<dyn std::error::Error>;

/// 1 target folder of this checkout, and where its copy goes.
struct Copy {
    workspace: &'static Workspace,
    manifest: PathBuf,
    from: PathBuf,
    to: PathBuf,
}

pub(crate) fn run(sh: &Shell, checkout: &Path) -> TaskOutcome {
    let checkout = absolute(checkout)?;
    let _alone = lock_alone(sh)?;
    let mut copies = Vec::new();
    for workspace in &WORKSPACES {
        let manifest = checkout.join(workspace.folder).join("Cargo.toml");
        let own = repo_root().join(workspace.folder).join("Cargo.toml");
        let from = target_folder(sh, &own)?;
        let to = target_folder(sh, &manifest)?;
        if to.exists() {
            return Err(format!("the checkout already has {}", to.display()).into());
        }
        if from.exists() {
            copies.push(Copy {
                workspace,
                manifest,
                from,
                to,
            });
        }
    }
    for copy in &copies {
        warm(sh, copy)?;
    }
    Ok(())
}

/// Cargo trusts the age of a file, so a copied build of this checkout's crates can count as one of
/// the other checkout's, whose sources differ. The copy gets its name only without those crates.
fn warm(sh: &Shell, copy: &Copy) -> TaskOutcome {
    let Copy {
        workspace,
        manifest,
        from,
        to,
    } = copy;
    let mut name = OsString::from(to);
    name.push(".warming");
    let half = PathBuf::from(name);
    // A run that stopped left it.
    if half.exists() {
        fs::remove_dir_all(&half)?;
    }
    output::status("Warming", &to.display().to_string());
    // A clone on APFS and on Btrfs: it takes no time and no space.
    let clone: &[&str] = if cfg!(target_os = "macos") {
        &["-c", "-R", "-p"]
    } else {
        &["-a", "--reflink=auto"]
    };
    cmd!(sh, "cp {clone...} {from} {half}").quiet().run()?;
    keep_what_clean_reaches(&half, workspace.triple)?;
    let crates = local_crates(sh, manifest, None)?;
    let _env = sh.push_env("CARGO_TARGET_DIR", &half);
    let no_folder: [&OsStr; 0] = [];
    remove_crates(sh, manifest, workspace.triple, &no_folder, &crates)?;
    fs::rename(&half, to)?;
    Ok(())
}

/// `cargo clean -p` reaches the 2 profiles. Another folder, as of Kani or of another triple, could
/// keep a crate of this repository, so it leaves the copy.
fn keep_what_clean_reaches(target: &Path, triple: Option<&str>) -> Result<(), Failure> {
    for entry in fs::read_dir(target)? {
        let entry = entry?;
        let name = entry.file_name();
        let reached =
            name == "debug" || name == "release" || triple.is_some_and(|triple| name == triple);
        if entry.file_type()?.is_dir() && !reached {
            fs::remove_dir_all(entry.path())?;
        }
    }
    Ok(())
}
