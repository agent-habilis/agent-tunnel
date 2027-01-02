//! A folder of static files, and the answer to 1 request for it.

use std::fs::Metadata;
use std::io;
use std::ops::Range;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

use agent_tunnel_proto::{Headers, RequestHead, ResponseHead};
use percent_encoding::percent_decode_str;

use crate::list_entry::ListEntry;
use crate::listing;
use crate::mime;

/// How the share reads its files, for the viewer's status.
///
/// A file or listing reply sends it: `live` here, as each request reads the
/// disk. The same header as the browser provider's
/// (`web/src/client/utils/site/index.ts`).
pub const MODE_HEADER: &str = "x-agent-tunnel-mode";

/// What 1 request resolves to.
#[derive(Debug)]
#[non_exhaustive]
pub enum Answer {
    /// Send these bytes of this file. `body` is false for `HEAD`.
    File {
        /// The status and the headers.
        head: ResponseHead,
        /// The file on disk.
        path: PathBuf,
        /// The byte range of the file to send: all of it, or the range asked
        /// for.
        bytes: Range<u64>,
        /// False for `HEAD`: the head alone.
        body: bool,
    },
    /// Send this head and this short body.
    Fixed {
        /// The status and the headers.
        head: ResponseHead,
        /// The whole body.
        body: Vec<u8>,
    },
}

/// A folder of static files, served by the rules of a static web server;
/// or 1 file of a folder, alone.
#[derive(Debug, Clone)]
pub struct Site {
    root: PathBuf,
    /// The name of the 1 file served, for a file's site: every other path
    /// is 404, and the root lists this file alone.
    only: Option<String>,
}

impl Site {
    /// The site of the folder at `root`.
    ///
    /// # Errors
    /// The folder does not exist or is not a directory.
    pub fn open(root: &Path) -> io::Result<Self> {
        let root = root.canonicalize()?;
        if !root.is_dir() {
            return Err(io::Error::new(
                io::ErrorKind::NotADirectory,
                format!("{} is not a directory", root.display()),
            ));
        }
        Ok(Self { root, only: None })
    }

    /// The site of the file at `file` alone: its folder is the root, and
    /// nothing else in it is served or listed.
    ///
    /// # Errors
    /// The file does not exist, is not a file, or its name is not UTF-8.
    pub fn open_file(file: &Path) -> io::Result<Self> {
        let file = file.canonicalize()?;
        if !file.is_file() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("{} is not a file", file.display()),
            ));
        }
        let name = file.file_name().and_then(|name| name.to_str());
        let (Some(root), Some(name)) = (file.parent(), name) else {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("{} has no name a URL can hold", file.display()),
            ));
        };
        Ok(Self {
            root: root.to_path_buf(),
            only: Some(name.to_owned()),
        })
    }

    /// The name of the 1 file served, for a file's site.
    #[must_use]
    pub fn only(&self) -> Option<&str> {
        self.only.as_deref()
    }

    /// The folder, canonical.
    #[must_use]
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// What `request` resolves to: a file, a listing, a redirect or a
    /// refusal.
    pub async fn answer(&self, request: &RequestHead) -> Answer {
        let body = match request.method.as_str() {
            "GET" => true,
            "HEAD" => false,
            _ => {
                return fixed(
                    405,
                    vec![("allow".into(), "GET, HEAD".into())],
                    "method not allowed",
                );
            }
        };
        let Some(relative) = relative_path(&request.path) else {
            return fixed(400, vec![], "bad path");
        };
        // `.env`, `.git/` and the like hold secrets more often than pages:
        // the listing hides them, and a direct URL finds nothing either.
        if is_hidden(&relative) {
            return fixed(404, vec![], "not found");
        }
        // A file's site: the root lists the file, and only its own path
        // finds anything, and only while that path is the file itself: a
        // symlink or a folder swapped in under its name serves nothing.
        if let Some(only) = &self.only {
            if relative.as_os_str().is_empty() {
                return self.listing(&self.root, &relative, body).await;
            }
            let path = self.root.join(only);
            let is_only =
                relative == Path::new(only) && !request_path(&request.path).ends_with('/');
            let is_itself = tokio::fs::canonicalize(&path)
                .await
                .is_ok_and(|real| real == path);
            let is_file = tokio::fs::symlink_metadata(&path)
                .await
                .is_ok_and(|metadata| metadata.is_file());
            if !(is_only && is_itself && is_file) {
                return fixed(404, vec![], "not found");
            }
        }

        let mut path = self.root.join(&relative);
        let Ok(metadata) = tokio::fs::metadata(&path).await else {
            return fixed(404, vec![], "not found");
        };
        if metadata.is_dir() {
            // A link can name a hidden folder, or 1 outside the root: check
            // the real folder before its listing or redirect says anything.
            let Ok(real_dir) = tokio::fs::canonicalize(&path).await else {
                return fixed(404, vec![], "not found");
            };
            if real_dir.strip_prefix(&self.root).map_or(true, is_hidden) {
                return fixed(404, vec![], "not found");
            }
            // A directory URL without its slash would resolve the relative
            // links of its index.html 1 level too high.
            if !request_path(&request.path).ends_with('/') {
                return redirect_to_slash(&request.path);
            }
            let index = path.join("index.html");
            // The viewer walks a folder by its listings to zip it, also below
            // a folder that has its own page.
            if asks_listing(&request.path) || tokio::fs::metadata(&index).await.is_err() {
                return self.listing(&path, &relative, body).await;
            }
            path = index;
        }

        // A symlink can point out of the root, so check the real path.
        let Ok(real) = tokio::fs::canonicalize(&path).await else {
            return fixed(404, vec![], "not found");
        };
        let Ok(below) = real.strip_prefix(&self.root) else {
            return fixed(404, vec![], "not found");
        };
        if is_hidden(below) {
            return fixed(404, vec![], "not found");
        }
        let Ok(file_metadata) = tokio::fs::metadata(&real).await else {
            return fixed(404, vec![], "not found");
        };
        if !file_metadata.is_file() {
            return fixed(404, vec![], "not found");
        }

        let size = file_metadata.len();
        let content_type = ("content-type".into(), mime::content_type(&real).into());
        let range = if body {
            requested_range(&request.headers, size)
        } else {
            Ranged::Whole
        };
        let (status, bytes, mut headers) = match range {
            Ranged::Unsatisfiable => {
                return fixed(
                    416,
                    vec![("content-range".into(), format!("bytes */{size}"))],
                    "range not satisfiable",
                );
            }
            Ranged::Whole => (200, 0..size, vec![content_type]),
            Ranged::Part(bytes) => {
                let content_range = format!("bytes {}-{}/{size}", bytes.start, bytes.end - 1);
                (
                    206,
                    bytes,
                    vec![content_type, ("content-range".into(), content_range)],
                )
            }
        };
        let length = (bytes.end - bytes.start).to_string();
        headers.extend([
            pair("content-length", &length),
            pair("accept-ranges", "bytes"),
            pair("cache-control", "no-cache"),
            // Each request reads the file from disk: the viewer's status says `live`.
            pair(MODE_HEADER, "live"),
        ]);
        Answer::File {
            head: ResponseHead { status, headers },
            path: real,
            bytes,
            body,
        }
    }
}

/// What part of a file a request asks for.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Ranged {
    Whole,
    /// A part, end exclusive. Never empty.
    Part(Range<u64>),
    Unsatisfiable,
}

/// The range that a request asks for, by RFC 9110 § 14. A malformed range,
/// several ranges, or an `If-Range` give the whole file: an `If-Range` can
/// never match, because no reply carries a validator.
fn requested_range(headers: &Headers, size: u64) -> Ranged {
    let Some(value) = header_value(headers, "range") else {
        return Ranged::Whole;
    };
    if header_value(headers, "if-range").is_some() {
        return Ranged::Whole;
    }
    let Some((first, last)) = value
        .strip_prefix("bytes=")
        .and_then(|spec| spec.split_once('-'))
    else {
        return Ranged::Whole;
    };
    let spec = match (first, last) {
        ("", suffix) => digits(suffix).map(Spec::Suffix),
        (start, "") => digits(start).map(Spec::From),
        (start, end) => digits(start)
            .zip(digits(end))
            .map(|(start, end)| Spec::Span(start, end)),
    };
    spec.map_or(Ranged::Whole, |spec| resolve(spec, size))
}

/// 1 byte range as a `Range` header writes it, before the size of the file
/// is known.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Spec {
    /// `bytes=-N`: the last N bytes.
    Suffix(u64),
    /// `bytes=N-`: from byte N to the end.
    From(u64),
    /// `bytes=N-M`: bytes N to M, both included.
    Span(u64, u64),
}

/// The part of a file of `size` bytes that `spec` names. A span that ends
/// before it starts is malformed: the whole file.
pub(crate) fn resolve(spec: Spec, size: u64) -> Ranged {
    let (start, end) = match spec {
        Spec::Suffix(0) => return Ranged::Unsatisfiable,
        Spec::Suffix(suffix) => (size.saturating_sub(suffix), u64::MAX),
        Spec::From(start) => (start, u64::MAX),
        Spec::Span(start, end) if start > end => return Ranged::Whole,
        Spec::Span(start, end) => (start, end),
    };
    if start >= size {
        Ranged::Unsatisfiable
    } else {
        Ranged::Part(start..end.min(size - 1) + 1)
    }
}

/// The value of the header `name`, trimmed, matched without case.
fn header_value<'a>(headers: &'a Headers, name: &str) -> Option<&'a str> {
    let (_, value) = headers
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))?;
    Some(value.trim())
}

/// A number of a range: ASCII digits only. `u64::from_str` takes a leading
/// `+`, which a range must not have.
fn digits(text: &str) -> Option<u64> {
    if !text.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

/// A header as the head holds it.
fn pair(name: &str, value: &str) -> (String, String) {
    (name.to_owned(), value.to_owned())
}

/// When a file last changed, in milliseconds since the Unix epoch.
fn modified_millis(metadata: &Metadata) -> Option<i64> {
    let since = metadata.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
    i64::try_from(since.as_millis()).ok()
}

impl Site {
    /// The page for a folder with no `index.html`.
    async fn listing(&self, dir: &Path, relative: &Path, body: bool) -> Answer {
        let Some(entries) = self.entries(dir, relative).await else {
            return fixed(404, vec![], "not found");
        };
        let mut folder = String::from("/");
        for part in relative {
            folder.push_str(&part.to_string_lossy());
            folder.push('/');
        }
        let html = listing::render_listing(&folder, &entries);
        let length = html.len().to_string();
        Answer::Fixed {
            head: ResponseHead {
                status: 200,
                headers: vec![
                    pair("content-type", "text/html; charset=utf-8"),
                    pair("content-length", &length),
                    pair("cache-control", "no-cache"),
                    pair(MODE_HEADER, "live"),
                ],
            },
            body: if body { html.into_bytes() } else { Vec::new() },
        }
    }

    /// The entries of a folder in the root, or `None` if it is not one. An
    /// entry whose real path leaves the root is left out: its link would 404.
    /// So is a folder that is this folder or one above it on the way here
    /// (`loop -> .`): a walk of the listings, as the viewer's Download does,
    /// would go round it without end.
    async fn entries(&self, dir: &Path, relative: &Path) -> Option<Vec<ListEntry>> {
        let folder = tokio::fs::canonicalize(dir).await.ok()?;
        if !folder.starts_with(&self.root) {
            return None;
        }
        // The real path of each folder on the way: the root, then 1 more
        // part of the URL at a time, down to this folder.
        let mut above = vec![self.root.clone()];
        let mut way = self.root.clone();
        for part in relative {
            way.push(part);
            above.push(tokio::fs::canonicalize(&way).await.ok()?);
        }
        let mut read = tokio::fs::read_dir(&folder).await.ok()?;
        let mut entries = Vec::new();
        while let Ok(Some(entry)) = read.next_entry().await {
            // A name that is not UTF-8 has no URL that leads back to it.
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if self.only.as_ref().is_some_and(|only| *only != name) {
                continue;
            }
            let Ok(target) = tokio::fs::canonicalize(entry.path()).await else {
                continue;
            };
            if !target.starts_with(&self.root) {
                continue;
            }
            let Ok(metadata) = tokio::fs::metadata(&target).await else {
                continue;
            };
            if metadata.is_dir() && above.contains(&target) {
                continue;
            }
            entries.push(ListEntry {
                name,
                dir: metadata.is_dir(),
                size: if metadata.is_dir() { 0 } else { metadata.len() },
                modified: modified_millis(&metadata),
            });
        }
        Some(entries)
    }
}

/// The path without its query or fragment.
fn request_path(path: &str) -> &str {
    path.split(['?', '#']).next().unwrap_or_default()
}

/// Whether a path below the root has a hidden part: a name that starts
/// with a dot. `.well-known` is a public convention, so it is served.
fn is_hidden(relative: &Path) -> bool {
    relative.components().any(|component| {
        let Component::Normal(part) = component else {
            return false;
        };
        let part = part.to_string_lossy();
        part.starts_with('.') && part != ".well-known"
    })
}

/// The query that asks a folder for its listing, even with an `index.html`:
/// the same as the browser provider's (`LISTING_QUERY`).
const LISTING_QUERY: &str = "agent-tunnel-listing";

fn asks_listing(path: &str) -> bool {
    let without_fragment = path.split('#').next().unwrap_or_default();
    without_fragment
        .split_once('?')
        .is_some_and(|(_, query)| query.split('&').any(|part| part == LISTING_QUERY))
}

/// The decoded path below the root, or `None` if it leaves the root.
fn relative_path(path: &str) -> Option<PathBuf> {
    let path = request_path(path);
    if !path.starts_with('/') {
        return None;
    }
    let decoded = percent_decode_str(path).decode_utf8().ok()?;
    let mut relative = PathBuf::new();
    for component in Path::new(decoded.as_ref()).components() {
        match component {
            Component::RootDir | Component::CurDir => {}
            Component::Normal(part) => relative.push(part),
            Component::ParentDir | Component::Prefix(_) => return None,
        }
    }
    Some(relative)
}

/// `301` to the same path with a slash. The location is relative, so it
/// stays correct below whatever prefix the browser mounts the site at.
fn redirect_to_slash(path: &str) -> Answer {
    let bare = request_path(path);
    let last = bare.rsplit('/').next().unwrap_or_default();
    let query = &path[bare.len()..];
    fixed(
        301,
        vec![("location".into(), format!("{last}/{query}"))],
        "moved",
    )
}

fn fixed(status: u16, mut headers: Headers, text: &str) -> Answer {
    headers.push(("content-type".into(), "text/plain; charset=utf-8".into()));
    headers.push(("content-length".into(), text.len().to_string()));
    Answer::Fixed {
        head: ResponseHead { status, headers },
        body: text.as_bytes().to_vec(),
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    #[cfg(unix)]
    use std::os::unix::fs::symlink;

    use anyhow::Result;
    use tempfile::{TempDir, tempdir};

    use super::{Answer, MODE_HEADER, RequestHead, ResponseHead, Site};

    fn site() -> Result<(TempDir, Site)> {
        let dir = tempdir()?;
        fs::write(dir.path().join("index.html"), "<h1>home</h1>")?;
        fs::create_dir(dir.path().join("docs"))?;
        fs::write(dir.path().join("docs/index.html"), "docs")?;
        fs::write(dir.path().join("a b.css"), "body{}")?;
        let site = Site::open(dir.path())?;
        Ok((dir, site))
    }

    /// The status of a fixed answer (a refusal, a redirect, a listing).
    async fn fixed_status(site: &Site, path: &str) -> u16 {
        let Answer::Fixed { head, .. } = site.answer(&get(path)).await else {
            panic!("expected a fixed answer for {path}");
        };
        head.status
    }

    fn get(path: &str) -> RequestHead {
        RequestHead {
            method: "GET".into(),
            path: path.into(),
            headers: vec![],
        }
    }

    fn header<'a>(head: &'a ResponseHead, name: &str) -> Option<&'a str> {
        head.headers
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.as_str())
    }

    #[tokio::test]
    async fn the_root_serves_index_html() -> Result<()> {
        let (_dir, site) = site()?;
        let Answer::File {
            head, path, body, ..
        } = site.answer(&get("/")).await
        else {
            panic!("expected a file");
        };
        assert_eq!(
            head.status, 200,
            "the root of a folder with an index is found"
        );
        assert!(body, "a GET reply carries the file");
        assert!(
            path.ends_with("index.html"),
            "the root resolves to {}",
            path.display()
        );
        assert_eq!(
            header(&head, "content-type"),
            Some("text/html; charset=utf-8"),
            "an HTML page says its charset"
        );
        assert_eq!(
            header(&head, "content-length"),
            Some("13"),
            "the bytes of <h1>home</h1>"
        );
        assert_eq!(
            header(&head, MODE_HEADER),
            Some("live"),
            "each request reads the file from disk"
        );
        Ok(())
    }

    #[tokio::test]
    async fn a_percent_encoded_name_is_decoded() -> Result<()> {
        let (_dir, site) = site()?;
        let Answer::File { path, .. } = site.answer(&get("/a%20b.css?v=1")).await else {
            panic!("expected a file");
        };
        assert!(
            path.ends_with("a b.css"),
            "%20 is a space, and the query is cut: {}",
            path.display()
        );
        Ok(())
    }

    #[tokio::test]
    async fn a_directory_without_a_slash_redirects() -> Result<()> {
        let (_dir, site) = site()?;
        let Answer::Fixed { head, .. } = site.answer(&get("/docs?x=1")).await else {
            panic!("expected a redirect");
        };
        assert_eq!(head.status, 301, "a folder named without its slash moves");
        assert_eq!(
            header(&head, "location"),
            Some("docs/?x=1"),
            "the move is relative and keeps the query"
        );
        Ok(())
    }

    #[tokio::test]
    async fn a_directory_with_a_slash_serves_its_index() -> Result<()> {
        let (_dir, site) = site()?;
        let Answer::File { path, .. } = site.answer(&get("/docs/")).await else {
            panic!("expected a file");
        };
        assert!(
            path.ends_with("docs/index.html"),
            "a folder resolves to {}",
            path.display()
        );
        Ok(())
    }

    #[tokio::test]
    async fn the_listing_query_lists_a_folder_with_its_own_page() -> Result<()> {
        let (_dir, site) = site()?;
        let (head, html) = listing_of(site.answer(&get("/docs/?agent-tunnel-listing")).await)?;
        assert_eq!(head.status, 200, "the viewer walks every folder to zip it");
        assert!(
            html.contains("<span class=\"name\">index.html</span>"),
            "the folder's own page is a row of its listing: {html}"
        );
        Ok(())
    }

    #[tokio::test]
    async fn a_missing_file_is_404() -> Result<()> {
        let (_dir, site) = site()?;
        let Answer::Fixed { head, .. } = site.answer(&get("/nope.js")).await else {
            panic!("expected a 404");
        };
        assert_eq!(head.status, 404, "no file of that name in the folder");
        Ok(())
    }

    #[tokio::test]
    async fn a_hidden_file_or_folder_is_404_even_by_direct_url() -> Result<()> {
        let (dir, site) = site()?;
        fs::write(dir.path().join(".env"), "SECRET=1")?;
        fs::create_dir_all(dir.path().join(".git"))?;
        fs::write(dir.path().join(".git/config"), "[core]")?;
        fs::create_dir_all(dir.path().join("docs/.private"))?;
        fs::write(dir.path().join("docs/.private/key"), "k")?;
        symlink(dir.path().join(".env"), dir.path().join("env.txt"))?;
        symlink(dir.path().join("docs/.private"), dir.path().join("public"))?;
        for path in [
            "/.env",
            "/.git/config",
            "/%2egit/config",
            "/docs/.private/key",
            "/env.txt",
            "/public/",
            "/public",
        ] {
            assert_eq!(
                fixed_status(&site, path).await,
                404,
                "{path} reaches a dotfile, which may hold a secret"
            );
        }
        fs::create_dir_all(dir.path().join(".well-known"))?;
        fs::write(dir.path().join(".well-known/security.txt"), "Contact: x")?;
        assert!(
            matches!(
                site.answer(&get("/.well-known/security.txt")).await,
                Answer::File { .. }
            ),
            ".well-known is public by convention"
        );
        Ok(())
    }

    #[tokio::test]
    async fn a_parent_component_is_refused() -> Result<()> {
        let (_dir, site) = site()?;
        for path in ["/../etc/passwd", "/docs/../../x", "/%2e%2e/x"] {
            assert_eq!(
                fixed_status(&site, path).await,
                400,
                "{path} climbs out of the root"
            );
        }
        Ok(())
    }

    #[tokio::test]
    async fn a_symlink_out_of_the_root_is_404() -> Result<()> {
        let outside = tempdir()?;
        fs::write(outside.path().join("secret.txt"), "secret")?;
        let (dir, site) = site()?;
        symlink(outside.path().join("secret.txt"), dir.path().join("s.txt"))?;
        let Answer::Fixed { head, .. } = site.answer(&get("/s.txt")).await else {
            panic!("expected a 404");
        };
        assert_eq!(head.status, 404, "the link's real path is outside the root");
        Ok(())
    }

    #[tokio::test]
    async fn head_has_no_body() -> Result<()> {
        let (_dir, site) = site()?;
        let request = RequestHead {
            method: "HEAD".into(),
            ..get("/")
        };
        let Answer::File { body, .. } = site.answer(&request).await else {
            panic!("expected a file");
        };
        assert!(!body, "a HEAD reply carries the head alone");
        Ok(())
    }

    #[tokio::test]
    async fn post_is_405() -> Result<()> {
        let (_dir, site) = site()?;
        let request = RequestHead {
            method: "POST".into(),
            ..get("/")
        };
        let Answer::Fixed { head, .. } = site.answer(&request).await else {
            panic!("expected a 405");
        };
        assert_eq!(
            head.status, 405,
            "a folder of files answers GET and HEAD only"
        );
        Ok(())
    }

    #[tokio::test]
    async fn a_file_site_serves_that_file_alone() -> Result<()> {
        let dir = tempdir()?;
        fs::write(dir.path().join("index.html"), "home")?;
        fs::write(dir.path().join("report.html"), "report")?;
        fs::write(dir.path().join("secret.txt"), "x")?;
        let site = Site::open_file(&dir.path().join("report.html"))?;
        let Answer::File { path, .. } = site.answer(&get("/report.html")).await else {
            panic!("expected the file");
        };
        assert!(path.ends_with("report.html"), "the file is served");
        for other in ["/secret.txt", "/index.html", "/report.html/x"] {
            assert_eq!(
                fixed_status(&site, other).await,
                404,
                "{other} is another file of the folder"
            );
        }
        let (head, html) = listing_of(site.answer(&get("/")).await)?;
        assert_eq!(head.status, 200, "the root lists the file, not index.html");
        assert!(html.contains("report.html"), "the file is listed: {html}");
        assert!(
            !html.contains("secret.txt") && !html.contains("href=\"index.html\""),
            "no other name of the folder shows: {html}"
        );
        Ok(())
    }

    #[tokio::test]
    async fn a_file_site_finds_its_file_by_any_spelling_of_its_path() -> Result<()> {
        let dir = tempdir()?;
        fs::write(dir.path().join("report.html"), "report")?;
        let site = Site::open_file(&dir.path().join("report.html"))?;
        for path in [
            "/%72eport.html",
            "/./report.html",
            "/report.html?agent-tunnel-listing",
        ] {
            assert!(
                matches!(site.answer(&get(path)).await, Answer::File { .. }),
                "{path} names the file"
            );
        }
        assert_eq!(
            fixed_status(&site, "/report.html/").await,
            404,
            "a file is no folder: its relative links would resolve 1 level deep"
        );
        let (_, html) = listing_of(site.answer(&get("/?agent-tunnel-listing")).await)?;
        assert!(
            html.contains("report.html"),
            "the listing query lists the file too"
        );
        Ok(())
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_file_site_serves_nothing_once_its_name_is_swapped() -> Result<()> {
        let dir = tempdir()?;
        let report = dir.path().join("report.html");
        fs::write(&report, "report")?;
        fs::write(dir.path().join("secret.txt"), "secret")?;
        fs::create_dir(dir.path().join("sub"))?;
        fs::write(dir.path().join("sub/index.html"), "sub")?;
        let site = Site::open_file(&report)?;

        fs::remove_file(&report)?;
        symlink(dir.path().join("secret.txt"), &report)?;
        assert_eq!(
            fixed_status(&site, "/report.html").await,
            404,
            "a link to another file of the folder serves nothing"
        );

        fs::remove_file(&report)?;
        symlink(dir.path().join("sub"), &report)?;
        assert_eq!(
            fixed_status(&site, "/report.html").await,
            404,
            "a link to a folder"
        );
        assert_eq!(
            fixed_status(&site, "/report.html/").await,
            404,
            "nor its index"
        );

        fs::remove_file(&report)?;
        fs::create_dir(&report)?;
        fs::write(report.join("index.html"), "x")?;
        assert_eq!(
            fixed_status(&site, "/report.html/").await,
            404,
            "a folder swapped in under the name serves nothing"
        );
        Ok(())
    }

    #[test]
    fn a_folder_is_no_file_site() -> Result<()> {
        let dir = tempdir()?;
        assert!(
            Site::open_file(dir.path()).is_err(),
            "a folder is opened with open"
        );
        Ok(())
    }

    fn ranged(range: &str) -> RequestHead {
        RequestHead {
            method: "GET".into(),
            path: "/a.mp3".into(),
            headers: vec![("range".into(), range.into())],
        }
    }

    fn media() -> Result<(TempDir, Site)> {
        let dir = tempdir()?;
        fs::write(dir.path().join("a.mp3"), "0123456789")?;
        let site = Site::open(dir.path())?;
        Ok((dir, site))
    }

    fn head_of(answer: Answer) -> ResponseHead {
        match answer {
            Answer::File { head, .. } | Answer::Fixed { head, .. } => head,
        }
    }

    #[tokio::test]
    async fn a_full_file_says_it_accepts_ranges() -> Result<()> {
        let (_dir, site) = media()?;
        let head = head_of(site.answer(&get("/a.mp3")).await);
        assert_eq!(
            header(&head, "accept-ranges"),
            Some("bytes"),
            "a whole file tells the player it can seek"
        );
        Ok(())
    }

    #[tokio::test]
    async fn a_range_is_206_with_its_content_range() -> Result<()> {
        let (_dir, site) = media()?;
        for (range, content_range, length) in [
            ("bytes=2-5", "bytes 2-5/10", "4"),
            ("bytes=7-", "bytes 7-9/10", "3"),
            ("bytes=8-99", "bytes 8-9/10", "2"),
            ("bytes=-3", "bytes 7-9/10", "3"),
            ("bytes=-50", "bytes 0-9/10", "10"),
        ] {
            let head = head_of(site.answer(&ranged(range)).await);
            assert_eq!(head.status, 206, "{range} is a part of the 10 bytes");
            assert_eq!(
                header(&head, "content-range"),
                Some(content_range),
                "{range} clamps to the 10 bytes"
            );
            assert_eq!(
                header(&head, "content-length"),
                Some(length),
                "{range}: the length of the part, not of the file"
            );
        }
        Ok(())
    }

    #[tokio::test]
    async fn a_range_past_the_end_is_416() -> Result<()> {
        let (_dir, site) = media()?;
        for range in ["bytes=10-", "bytes=-0"] {
            let head = head_of(site.answer(&ranged(range)).await);
            assert_eq!(head.status, 416, "{range} starts past the 10 bytes");
            assert_eq!(
                header(&head, "content-range"),
                Some("bytes */10"),
                "{range}: the refusal gives the size"
            );
        }
        Ok(())
    }

    #[tokio::test]
    async fn a_malformed_or_multiple_range_or_if_range_gives_the_whole_file() -> Result<()> {
        let (_dir, site) = media()?;
        for range in ["bytes=5-2", "bytes=a-b", "lines=1-2", "bytes=0-1,4-5"] {
            let head = head_of(site.answer(&ranged(range)).await);
            assert_eq!(head.status, 200, "{range} is ignored, the whole file goes");
        }
        let mut request = ranged("bytes=0-1");
        request.headers.push(("If-Range".into(), "\"x\"".into()));
        assert_eq!(
            head_of(site.answer(&request).await).status,
            200,
            "an If-Range never matches: no reply has a validator"
        );
        Ok(())
    }

    fn files() -> Result<(TempDir, Site)> {
        let dir = tempdir()?;
        fs::create_dir_all(dir.path().join("files/sub"))?;
        fs::write(dir.path().join("files/a b.txt"), "12345")?;
        fs::write(dir.path().join("files/.hidden"), "x")?;
        fs::create_dir(dir.path().join("empty"))?;
        let site = Site::open(dir.path())?;
        Ok((dir, site))
    }

    fn listing_of(answer: Answer) -> Result<(ResponseHead, String)> {
        let Answer::Fixed { head, body } = answer else {
            panic!("expected a listing");
        };
        Ok((head, String::from_utf8(body)?))
    }

    #[tokio::test]
    async fn a_folder_with_no_index_lists_its_entries() -> Result<()> {
        let (_dir, site) = files()?;
        let (head, html) = listing_of(site.answer(&get("/files/")).await)?;
        assert_eq!(head.status, 200, "a folder with no index gets a listing");
        assert_eq!(
            header(&head, "content-type"),
            Some("text/html; charset=utf-8"),
            "a listing is an HTML page"
        );
        let length = html.len().to_string();
        assert_eq!(
            header(&head, "content-length"),
            Some(length.as_str()),
            "the head counts the bytes of the page"
        );
        assert_eq!(
            header(&head, MODE_HEADER),
            Some("live"),
            "a listing says the mode, as a file reply does"
        );
        assert!(
            html.contains("<h1>Index of /files/</h1>"),
            "the title names the folder: {html}"
        );
        assert!(
            html.contains("<a href=\"sub/\"><span class=\"i i-folder\"></span><span class=\"name\">sub/</span>"),
            "a subfolder links with its slash: {html}"
        );
        assert!(
            html.contains("<a href=\"a%20b.txt\" target=\"_blank\" rel=\"noopener\"><span class=\"i i-file\"></span><span class=\"name\">a b.txt</span>"),
            "a name links percent-encoded: {html}"
        );
        assert!(!html.contains(".hidden"), "a dot file stays out: {html}");
        Ok(())
    }

    #[tokio::test]
    async fn the_root_with_no_index_lists_too() -> Result<()> {
        let (_dir, site) = files()?;
        let (head, html) = listing_of(site.answer(&get("/")).await)?;
        assert_eq!(head.status, 200, "the root with no index gets a listing");
        assert!(
            html.contains("<h1>Index of /</h1>"),
            "the title names the root: {html}"
        );
        assert!(
            !html.contains("Parent Directory"),
            "the root has no folder above it: {html}"
        );
        Ok(())
    }

    #[tokio::test]
    async fn head_of_a_listing_has_no_body() -> Result<()> {
        let (_dir, site) = files()?;
        let mut request = get("/empty/");
        request.method = "HEAD".into();
        let Answer::Fixed { head, body } = site.answer(&request).await else {
            panic!("expected a listing");
        };
        assert_eq!(
            head.status, 200,
            "a HEAD of a folder gets the listing's head"
        );
        assert_eq!(body, b"", "a HEAD reply carries no page");
        assert_ne!(
            header(&head, "content-length"),
            Some("0"),
            "the head still counts the page a GET would get"
        );
        Ok(())
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_listing_leaves_out_a_symlink_out_of_the_root() -> Result<()> {
        let outside = tempdir()?;
        fs::write(outside.path().join("secret.txt"), "secret")?;
        let (dir, site) = files()?;
        symlink(
            outside.path().join("secret.txt"),
            dir.path().join("files/link.txt"),
        )?;
        let (head, html) = listing_of(site.answer(&get("/files/")).await)?;
        assert_eq!(head.status, 200, "the folder still lists");
        assert!(
            html.contains("a b.txt"),
            "a file inside the root stays: {html}"
        );
        assert!(
            !html.contains("link.txt"),
            "a link out of the root would 404: {html}"
        );
        Ok(())
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_listing_leaves_out_a_folder_link_that_leads_back() -> Result<()> {
        let (dir, site) = files()?;
        symlink(".", dir.path().join("files/loop"))?;
        symlink("..", dir.path().join("files/sub/up"))?;
        fs::create_dir(dir.path().join("other"))?;
        symlink("../other", dir.path().join("files/aside"))?;
        let (_, html) = listing_of(site.answer(&get("/files/")).await)?;
        assert!(html.contains("sub/"), "a real folder stays: {html}");
        assert!(
            html.contains("aside/"),
            "a link to a folder that is not on the way stays: {html}"
        );
        assert!(
            !html.contains("loop/"),
            "a link to the folder itself would never end: {html}"
        );
        let (_, below) = listing_of(site.answer(&get("/files/sub/")).await)?;
        assert!(
            !below.contains("up/"),
            "a link to the folder above would never end: {below}"
        );
        Ok(())
    }
}
