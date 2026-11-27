// Fixed main DocumentPreviewCatalog: common images open as view-only previews
// with no text; other binary formats are refused instead of shown as text.
use std::path::Path;

const PREVIEW_ONLY: [&str; 5] = ["png", "jpg", "jpeg", "gif", "webp"];
const BINARY: [&str; 44] = [
    "png", "jpg", "jpeg", "gif", "bmp", "tiff", "tif", "webp", "ico", "icns", "pdf", "doc", "xls",
    "ppt", "docx", "xlsx", "pptx", "zip", "gz", "tar", "bz2", "7z", "rar", "dmg", "iso", "mp3",
    "mp4", "mov", "avi", "mkv", "wav", "aac", "flac", "exe", "dll", "dylib", "so", "o", "a",
    "class", "jar", "sqlite", "db", "woff",
];
const MORE_BINARY: [&str; 4] = ["woff2", "ttf", "otf", "eot"];

fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

pub(crate) fn is_preview_only(path: &Path) -> bool {
    PREVIEW_ONLY.contains(&extension(path).as_str())
}

pub(crate) fn is_unsupported(path: &Path) -> bool {
    let extension = extension(path);
    (BINARY.contains(&extension.as_str()) || MORE_BINARY.contains(&extension.as_str()))
        && !is_preview_only(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn images_preview_other_binaries_are_refused_and_text_stays_text() {
        assert!(
            is_preview_only(Path::new("/a/Photo.JPG"))
                && !is_unsupported(Path::new("/a/Photo.JPG"))
        );
        assert!(
            is_unsupported(Path::new("/a/report.pdf"))
                && is_unsupported(Path::new("/a/font.woff2"))
        );
        for name in [
            "/a/icon.svg",
            "/a/notes.md",
            "/a/Makefile",
            "/a/data.bmp.txt",
        ] {
            assert!(
                !is_preview_only(Path::new(name)) && !is_unsupported(Path::new(name)),
                "{name}"
            );
        }
    }
}
