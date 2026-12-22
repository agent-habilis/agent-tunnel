//! The `content-type` of a file.

use std::path::Path;

/// The `content-type` for a file, from its extension only.
///
/// A static site names its files, so the extension is enough, and no byte of
/// the file is read to guess.
#[must_use]
pub fn content_type(path: &Path) -> &'static str {
    let extension = path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(str::to_ascii_lowercase);
    match extension.as_deref() {
        Some("html" | "htm") => "text/html; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("js" | "mjs") => "text/javascript; charset=utf-8",
        Some("json" | "map") => "application/json",
        Some("txt" | "md" | "log") => "text/plain; charset=utf-8",
        Some("csv") => "text/csv; charset=utf-8",
        Some("tsv") => "text/tab-separated-values; charset=utf-8",
        Some("xml") => "application/xml",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("avif") => "image/avif",
        Some("ico") => "image/x-icon",
        Some("bmp") => "image/bmp",
        Some("tif" | "tiff") => "image/tiff",
        Some("heic") => "image/heic",
        Some("heif") => "image/heif",
        Some("jxl") => "image/jxl",
        Some("woff") => "font/woff",
        Some("woff2") => "font/woff2",
        Some("ttf") => "font/ttf",
        Some("otf") => "font/otf",
        Some("wasm") => "application/wasm",
        Some("pdf") => "application/pdf",
        Some("mp4" | "m4v") => "video/mp4",
        Some("mov") => "video/quicktime",
        Some("ogv") => "video/ogg",
        Some("webm") => "video/webm",
        Some("mp3") => "audio/mpeg",
        Some("wav") => "audio/wav",
        Some("m4a") => "audio/mp4",
        Some("aac") => "audio/aac",
        Some("oga" | "ogg" | "opus") => "audio/ogg",
        Some("flac") => "audio/flac",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use crate::mime;

    #[test]
    fn known_extensions_map_to_their_type() {
        for (file, expected) in [
            ("a/index.html", "text/html; charset=utf-8"),
            ("app.mjs", "text/javascript; charset=utf-8"),
            ("logo.SVG", "image/svg+xml"),
            ("f.woff2", "font/woff2"),
            ("clip.MOV", "video/quicktime"),
            ("song.opus", "audio/ogg"),
            ("data.csv", "text/csv; charset=utf-8"),
            ("scan.TIFF", "image/tiff"),
            ("photo.heic", "image/heic"),
            ("old.bmp", "image/bmp"),
        ] {
            assert_eq!(
                mime::content_type(Path::new(file)),
                expected,
                "{file}: the extension, in any case, picks the type"
            );
        }
    }

    /// The files that the viewer opens in a tab of their own
    /// (`web/src/client/utils/mime.ts`, `OWN_TAB`): each needs a type the browser
    /// shows or plays, or the tab downloads it.
    #[test]
    fn own_tab_extensions_have_a_type() {
        for extension in [
            "pdf", "mp4", "m4v", "mov", "webm", "ogv", "mp3", "m4a", "aac", "wav", "oga", "ogg",
            "opus", "flac", "txt", "csv", "tsv", "json", "log", "md",
        ] {
            let file = format!("a.{extension}");
            assert_ne!(
                mime::content_type(Path::new(&file)),
                "application/octet-stream",
                "{file}: an own-tab file is shown, not downloaded"
            );
        }
    }

    #[test]
    fn an_unknown_extension_is_octet_stream() {
        for file in ["data.bin", "Makefile"] {
            assert_eq!(
                mime::content_type(Path::new(file)),
                "application/octet-stream",
                "{file}: an extension with no known type, or none, gives bytes"
            );
        }
    }
}
