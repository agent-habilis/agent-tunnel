//! A new checkout that builds no dependency again.

use std::ffi::{OsStr, OsString};
use std::fs;
use std::path::{Path, PathBuf, absolute};

use xshell::{Shell, cmd};

use crate::TaskOutcome;
use crate::util::{
    WORKSPACES, Workspace, git, local_crates, lock_alone, output, remove_crates, repo_root,
    target_folder,
};

type Failure = Box<dyn std::error::Error>;

/// 1 target folder of this checkout, and where its copy goes.
struct Copy {
    workspace: &'static Workspace,
    from: PathBuf,
    to: PathBuf,
    half: PathBuf,
}

/// The records of the cleanup and the lock are of the folder that they are in.
const OWN_RECORDS: [&str; 3] = ["tasks.lock", "tasks.cleaned", "tasks.checked"];

pub(crate) fn run(sh: &Shell, checkout: &Path) -> TaskOutcome {
    let checkout = absolute(checkout)?;
    refuse_a_stranger(sh, &checkout)?;
    let _alone = lock_alone(sh)?;
    let mut copies = Vec::new();
    for workspace in &WORKSPACES {
        let from = target_folder(sh, &own_manifest(workspace))?;
        let to = target_folder(sh, &checkout.join(workspace.folder).join("Cargo.toml"))?;
        let mut name = OsString::from(&to);
        name.push(".tmp");
        let half = PathBuf::from(name);
        if let Some(taken) = [&to, &half].into_iter().find(|folder| folder.exists()) {
            let taken = taken.display();
            return Err(format!("the checkout already has {taken}; delete it first").into());
        }
        if from.exists() {
            copies.push(Copy {
                workspace,
                from,
                to,
                half,
            });
        }
    }
    // Each copy is ready before the first one gets its name.
    for copy in &copies {
        prepare(sh, copy)?;
    }
    for copy in &copies {
        fs::rename(&copy.half, &copy.to)?;
    }
    Ok(())
}

fn own_manifest(workspace: &Workspace) -> PathBuf {
    repo_root().join(workspace.folder).join("Cargo.toml")
}

/// Refuses a folder that is not the top of a checkout of this repository.
fn refuse_a_stranger(sh: &Shell, checkout: &Path) -> TaskOutcome {
    let asked = |folder: &Path| {
        git(sh)
            .arg("-C")
            .arg(folder)
            .args([
                "rev-parse",
                "--path-format=absolute",
                "--git-common-dir",
                "--show-toplevel",
            ])
            .quiet()
            .ignore_stderr()
            .read()
    };
    let own = asked(&repo_root())?;
    let same = asked(checkout).is_ok_and(|other| {
        let top = other.lines().nth(1).map(fs::canonicalize);
        other.lines().next() == own.lines().next()
            && matches!((top, fs::canonicalize(checkout)), (Some(Ok(top)), Ok(given)) if top == given)
    });
    if same {
        return Ok(());
    }
    let name = checkout.display();
    Err(format!("{name} is no checkout of this repository").into())
}

/// Cargo trusts the age of a file, so a copied build of this checkout's crates can count as one of
/// the other checkout's, whose sources differ. The copy gets its name only without those crates.
fn prepare(sh: &Shell, copy: &Copy) -> TaskOutcome {
    let Copy {
        workspace,
        from,
        to,
        half,
    } = copy;
    output::status("Warming", &to.display().to_string());
    // A clone on APFS and on Btrfs: it takes no time and no space.
    let clone: &[&str] = if cfg!(target_os = "macos") {
        &["-c", "-R", "-p"]
    } else {
        &["-a", "--reflink=auto"]
    };
    cmd!(sh, "cp {clone...} {from} {half}").quiet().run()?;
    for record in OWN_RECORDS {
        sh.remove_path(half.join(record))?;
    }
    keep_what_clean_reaches(half, workspace.triple)?;
    // The builds in the copy are of this checkout, so its crates and ids name them.
    let manifest = own_manifest(workspace);
    let crates = local_crates(sh, &manifest, None)?;
    // Not `--target-dir`: with it, cargo refuses a folder without its `CACHEDIR.TAG`.
    let _env = sh.push_env("CARGO_TARGET_DIR", half);
    let no_folder: [&OsStr; 0] = [];
    remove_crates(sh, &manifest, workspace.triple, &no_folder, &crates)?;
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
