//! Hot reload: watch a shared folder, and tell each viewer which files
//! changed.

use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use agent_tunnel_proto::Change;
use notify_debouncer_mini::notify::{self, RecommendedWatcher, RecursiveMode};
use notify_debouncer_mini::{DebounceEventResult, DebouncedEventBatch, Debouncer, new_debouncer};
use tokio::sync::broadcast;

/// Editors write a file in bursts (a temp file, a rename, a chmod). 1 batch
/// per burst means 1 reload.
const DEBOUNCE: Duration = Duration::from_millis(100);

/// A viewer that falls this far behind gets the next batches only.
const BACKLOG: usize = 16;

/// A failure to start a [`Watcher`].
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum WatchError {
    /// The OS watcher did not start.
    #[error("start the folder watcher")]
    Start(#[source] notify::Error),
    /// The OS watcher refused the folder.
    #[error("watch {}", .path.display())]
    Watch {
        /// The folder.
        path: PathBuf,
        /// What the OS watcher reported.
        #[source]
        source: notify::Error,
    },
}

/// Watches a folder for as long as it lives.
pub struct Watcher {
    changes: broadcast::Sender<Change>,
    _debouncer: Debouncer<RecommendedWatcher>,
}

impl std::fmt::Debug for Watcher {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.debug_struct("Watcher").finish_non_exhaustive()
    }
}

impl Watcher {
    /// Watch `root` and the folders below it. `root` is canonical, as
    /// [`Site::root`](crate::site::Site::root) is: the watcher reports
    /// canonical paths.
    ///
    /// # Errors
    /// The OS watcher does not start.
    pub fn start(root: &Path) -> Result<Self, WatchError> {
        let (changes, _) = broadcast::channel(BACKLOG);
        let sender = changes.clone();
        let base = root.to_path_buf();
        let mut debouncer = new_debouncer(DEBOUNCE, move |result: DebounceEventResult| {
            // No receiver: no viewer is connected.
            if let Some(change) = change_of(result, &base) {
                sender.send(change).ok();
            }
        })
        .map_err(WatchError::Start)?;
        debouncer
            .watcher()
            .watch(root, RecursiveMode::Recursive)
            .map_err(|source| WatchError::Watch {
                path: root.to_path_buf(),
                source,
            })?;
        Ok(Self {
            changes,
            _debouncer: debouncer,
        })
    }

    /// The sender that viewers subscribe to.
    #[must_use]
    pub fn changes(&self) -> broadcast::Sender<Change> {
        self.changes.clone()
    }
}

/// The change to tell the viewers of, from a batch of the watcher under
/// `base`. `None` when no file a viewer can load changed.
fn change_of(result: DebounceEventResult, base: &Path) -> Option<Change> {
    match result {
        Ok(DebouncedEventBatch::Events(events)) => {
            // A folder event comes with the events of its files, and some
            // OSes report a folder for a file edit.
            let files = events.iter().filter(|event| !event.path.is_dir());
            let mut paths: Vec<String> = files
                .filter_map(|event| site_path(base, &event.path))
                .collect();
            paths.sort();
            paths.dedup();
            (!paths.is_empty()).then_some(Change { paths })
        }
        // Events were lost: the viewer cannot know what changed.
        Ok(DebouncedEventBatch::Rescan) => Some(Change { paths: vec![] }),
        Ok(_) => None,
        Err(error) => {
            tracing::warn!(%error, "the folder watcher failed");
            None
        }
    }
}

/// `/css/site.css` for `<root>/css/site.css`; `None` for a path outside the
/// root or for the root itself. A hidden file is not served, so its change
/// does not count either.
#[must_use]
pub fn site_path(root: &Path, path: &Path) -> Option<String> {
    let relative: PathBuf = path.strip_prefix(root).ok()?.to_path_buf();
    let mut parts = Vec::new();
    for component in relative.components() {
        let Component::Normal(part) = component else {
            return None;
        };
        let part = part.to_str()?;
        if part.starts_with('.') {
            return None;
        }
        parts.push(part);
    }
    if parts.is_empty() {
        return None;
    }
    Some(format!("/{}", parts.join("/")))
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    #[test]
    fn a_path_below_the_root_maps_to_its_site_path() {
        let root = Path::new("/srv/site");
        assert_eq!(
            super::site_path(root, Path::new("/srv/site/css/site.css")).as_deref(),
            Some("/css/site.css"),
            "a file in a subfolder keeps its folders, with a leading slash"
        );
        assert_eq!(
            super::site_path(root, Path::new("/srv/site/name with spaces.txt")).as_deref(),
            Some("/name with spaces.txt"),
            "spaces stay as they are: the viewer compares decoded paths"
        );
    }

    #[test]
    fn the_root_hidden_files_and_outside_paths_do_not_count() {
        let root = Path::new("/srv/site");
        assert_eq!(
            super::site_path(root, Path::new("/srv/site")),
            None,
            "the root is no file a page loads"
        );
        assert_eq!(
            super::site_path(root, Path::new("/srv/site/.git/index")),
            None,
            "a file in a hidden folder is never served"
        );
        assert_eq!(
            super::site_path(root, Path::new("/srv/site/a/.swp")),
            None,
            "a hidden file is never served"
        );
        assert_eq!(
            super::site_path(root, Path::new("/srv/other/a.css")),
            None,
            "a path outside the root belongs to no viewer"
        );
    }
}
