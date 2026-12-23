//! Which folders and files `share_folder` may share. The model is told to
//! share the folder that holds the artifact; this stops the slips that would
//! publish far more: the disk, the home folder or any folder above it, a
//! hidden folder (`~/.ssh`, `~/.aws`), `~/Library`, and the system's own
//! trees. A file is shared alone, so it may sit in any folder but those
//! that hold settings and keys.

use std::path::{Component, Path, PathBuf};

use anyhow::{Context as _, Result, bail};

use super::shareable::Shareable;

/// macOS shows the data volume at `/` and again here: the same folder, by
/// a longer path, which `canonicalize` keeps.
const DATA_VOLUME: &str = "/System/Volumes/Data";

/// Folders refused whole, with all below them.
const SYSTEM_TREES: [&str; 16] = [
    "/System",
    "/Library",
    "/usr",
    "/bin",
    "/sbin",
    "/etc",
    "/dev",
    "/private/etc",
    "/private/var/db",
    "/private/var/log",
    // Linux.
    "/boot",
    "/proc",
    "/sys",
    "/var/db",
    "/var/lib",
    "/var/log",
];

/// Folders refused themselves, as they hold everyone's files; a folder
/// below them is fine (`/tmp/report`).
const SYSTEM_ROOTS: [&str; 10] = [
    "/Applications",
    "/Volumes",
    "/opt",
    "/opt/homebrew",
    "/private",
    "/private/tmp",
    "/private/var",
    // Linux: a removable disk mounts below it, at /run/media/<user>/<disk>.
    "/run",
    "/tmp",
    "/var",
];

/// The folders of home that hold all the user's files of a kind: refused
/// themselves, so `~/Desktop` is not shared for `~/Desktop/report.html`. A
/// folder inside them is fine (`~/Documents/site`).
const PERSONAL_FOLDERS: [&str; 7] = [
    "Desktop",
    "Documents",
    "Downloads",
    "Movies",
    "Music",
    "Pictures",
    "Public",
];

/// The folder or file `path` names, made absolute and canonical, or why it
/// may not be shared. `~` is the home folder. A relative path is refused:
/// it would resolve against the app's working directory, often `/`.
pub(crate) fn shareable(path: &str, home: &Path) -> Result<Shareable> {
    let expanded: PathBuf = match path.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with('/') => {
            home.join(rest.trim_start_matches('/'))
        }
        _ => PathBuf::from(path),
    };
    if !expanded.is_absolute() {
        bail!(
            "pass an absolute path, not {path}: a relative one resolves against the app's working directory"
        );
    }
    let real = std::fs::canonicalize(&expanded)
        .with_context(|| format!("nothing at {}", expanded.display()))?;
    if real.is_dir() {
        refuse_broad(&real, home)?;
        return Ok(Shareable::Folder(real));
    }
    if !real.is_file() {
        bail!("{} is neither a folder nor a file", real.display());
    }
    refuse_private(&real, home)?;
    Ok(Shareable::File(real))
}

/// The home folder, from `HOME`.
pub(crate) fn home() -> Result<PathBuf> {
    let home = std::env::var_os("HOME")
        .filter(|home| !home.is_empty())
        .context("HOME is not set")?;
    std::fs::canonicalize(PathBuf::from(home)).context("HOME is not a folder")
}

fn refuse_broad(folder: &Path, home: &Path) -> Result<()> {
    let refuse =
        |why: &str| -> Result<()> { bail!("refusing to share {}: {why}", folder.display()) };
    // By file identity, so another path to the same folder is caught too.
    if home.ancestors().any(|above| same_folder(above, folder)) {
        return refuse(
            "it is the home folder, or holds it; share the folder that holds the artifact",
        );
    }
    refuse_private(folder, home)?;
    let plain = without_data_volume(folder);
    let home = without_data_volume(home);
    if PERSONAL_FOLDERS.iter().any(|name| plain == home.join(name)) {
        return refuse(
            "it holds all the user's files of a kind; put the artifact in a folder of its own inside it, and share that",
        );
    }
    let temp = std::fs::canonicalize(std::env::temp_dir()).map(|temp| without_data_volume(&temp));
    if temp.is_ok_and(|temp| temp.starts_with(&plain)) {
        return refuse(
            "it is the temporary folder of every app, or holds it; share a folder inside it",
        );
    }
    if is_volume_root(folder) {
        return refuse("it is the root of a disk; share the folder that holds the artifact");
    }
    if SYSTEM_ROOTS.iter().any(|root| plain == Path::new(root)) {
        return refuse("it is a system folder");
    }
    Ok(())
}

/// Refuses a folder or file that holds settings, keys or the system's own
/// files: a hidden part (`~/.ssh`, `.env`), `~/Library`, a system tree.
fn refuse_private(path: &Path, home: &Path) -> Result<()> {
    let refuse = |why: &str| -> Result<()> { bail!("refusing to share {}: {why}", path.display()) };
    let plain = without_data_volume(path);
    let home = without_data_volume(home);
    if plain.components().any(
        |part| matches!(part, Component::Normal(name) if name.to_string_lossy().starts_with('.')),
    ) {
        return refuse(
            "a hidden name holds settings and keys; copy the artifact to a path with no hidden part, and share that",
        );
    }
    if plain.starts_with(home.join("Library")) {
        return refuse("~/Library holds the settings and data of every app");
    }
    if SYSTEM_TREES.iter().any(|tree| plain.starts_with(tree)) {
        return refuse("it is in a system folder");
    }
    Ok(())
}

/// `path` as `/` shows it, without the data volume's longer prefix.
fn without_data_volume(path: &Path) -> PathBuf {
    path.strip_prefix(DATA_VOLUME)
        .map_or_else(|_| path.to_path_buf(), |rest| Path::new("/").join(rest))
}

/// Whether `folder` is the root of a mounted disk: its device differs from
/// its parent's.
fn is_volume_root(folder: &Path) -> bool {
    use std::os::unix::fs::MetadataExt as _;
    let Some(parent) = folder.parent() else {
        return true;
    };
    match (std::fs::metadata(folder), std::fs::metadata(parent)) {
        (Ok(inner), Ok(outer)) => inner.dev() != outer.dev(),
        _ => false,
    }
}

/// Whether 2 paths are the same folder on disk.
fn same_folder(left: &Path, right: &Path) -> bool {
    use std::os::unix::fs::MetadataExt as _;
    match (std::fs::metadata(left), std::fs::metadata(right)) {
        (Ok(left), Ok(right)) => left.dev() == right.dev() && left.ino() == right.ino(),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::super::shareable::Shareable;

    fn refused(path: &str, home: &Path) -> bool {
        super::shareable(path, home).is_err()
    }

    #[test]
    fn the_disk_home_and_every_folder_above_home_are_refused() -> anyhow::Result<()> {
        let base = tempfile::Builder::new().prefix("guard").tempdir()?;
        let home = std::fs::canonicalize(base.path())?.join("users/me");
        std::fs::create_dir_all(home.join("site"))?;
        for path in ["/", "~", "~/"] {
            assert!(
                refused(path, &home),
                "{path} publishes everything the user has"
            );
        }
        for above in home.ancestors() {
            assert!(
                refused(&above.display().to_string(), &home),
                "{} holds the home folder",
                above.display()
            );
        }
        assert!(
            matches!(super::shareable("~/site", &home), Ok(Shareable::Folder(_))),
            "a project folder in home is what share_folder is for"
        );
        Ok(())
    }

    #[test]
    fn hidden_library_system_and_relative_paths_are_refused() -> anyhow::Result<()> {
        let base = tempfile::Builder::new().prefix("guard").tempdir()?;
        let home = std::fs::canonicalize(base.path())?;
        for dir in [
            ".ssh",
            "work/.git",
            "Library/Caches",
            "Desktop",
            "Downloads",
            "Documents/site",
            "site",
        ] {
            std::fs::create_dir_all(home.join(dir))?;
        }
        std::fs::write(home.join("site/report.html"), "x")?;
        for path in [
            "~/.ssh",
            "~/work/.git",
            "~/Library",
            "~/Library/Caches",
            "~/Desktop",
            "~/Downloads",
            "/etc",
            "/usr/bin",
            "/Volumes",
            "/tmp",
        ] {
            assert!(refused(path, &home), "{path} is not an artifact's folder");
        }
        assert!(
            refused("site", &home),
            "a relative path resolves against an unknown working directory"
        );
        Ok(())
    }

    #[test]
    fn a_file_is_shared_alone_unless_it_is_private() -> anyhow::Result<()> {
        let base = tempfile::Builder::new().prefix("guard").tempdir()?;
        let home = std::fs::canonicalize(base.path())?;
        for dir in ["site", "Downloads", ".ssh", "Library/Prefs", "work"] {
            std::fs::create_dir_all(home.join(dir))?;
        }
        for file in [
            "site/report.html",
            "Downloads/photo.jpg",
            ".ssh/id_ed25519",
            "Library/Prefs/app.plist",
            "work/.env",
        ] {
            std::fs::write(home.join(file), "x")?;
        }
        assert_eq!(
            super::shareable("~/site/report.html", &home)?,
            Shareable::File(home.join("site/report.html")),
            "a file is shared as itself"
        );
        assert!(
            matches!(
                super::shareable("~/Downloads/photo.jpg", &home),
                Ok(Shareable::File(_))
            ),
            "a file in a personal folder is fine: its folder is not served"
        );
        for path in [
            "~/.ssh/id_ed25519",
            "~/Library/Prefs/app.plist",
            "~/work/.env",
        ] {
            assert!(refused(path, &home), "{path} holds settings or keys");
        }
        assert!(refused("/etc/hosts", &home), "a system file is no artifact");
        Ok(())
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_home_folder_by_its_data_volume_path_is_refused() -> anyhow::Result<()> {
        let home = super::home()?;
        let alias = Path::new(super::DATA_VOLUME).join(home.strip_prefix("/")?);
        if alias.is_dir() {
            assert!(
                refused(&alias.display().to_string(), &home),
                "the same home folder by another path"
            );
        }
        Ok(())
    }
}
