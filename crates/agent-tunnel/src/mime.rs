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
        Some("txt" | "md") => "text/plain; charset=utf-8",
        Some("xml") => "application/xml",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("avif") => "image/avif",
        Some("ico") => "image/x-icon",
        Some("woff") => "font/woff",
        Some("woff2") => "font/woff2",
        Some("ttf") => "font/ttf",
        Some("otf") => "font/otf",
        Some("wasm") => "application/wasm",
        Some("pdf") => "application/pdf",
        Some("mp4") => "video/mp4",
        Some("webm") => "video/webm",
        Some("mp3") => "audio/mpeg",
        Some("wav") => "audio/wav",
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
        ] {
            assert_eq!(
                mime::content_type(Path::new(file)),
                expected,
                "{file}: the extension, in any case, picks the type"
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
