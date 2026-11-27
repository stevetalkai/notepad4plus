// Fixed main MarkdownImageAssetImport: `name.md` stores images in the sibling
// `name.assets` folder, names continue as `name-1.ext`, and the Markdown path
// encodes each segment. New files are created exclusively, never overwritten.
use super::error;
use crate::files::FileError;
use std::{
    fs::{File, OpenOptions},
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
};

pub(super) const SUPPORTED_EXTENSIONS: [&str; 13] = [
    "avif", "bmp", "gif", "heic", "heif", "ico", "jpeg", "jpg", "png", "svg", "tif", "tiff", "webp",
];
/// A4 content width used by the original editor for its suggested size.
pub(super) const A4_CONTENT_MAX_WIDTH: u32 = 698;

pub(super) fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

pub fn is_supported_name(path: &Path) -> bool {
    SUPPORTED_EXTENSIONS.contains(&extension(path).as_str())
}

pub(super) fn is_gif(path: &Path) -> bool {
    extension(path) == "gif"
}

pub fn directory_name(markdown: &Path) -> String {
    let stem = markdown
        .file_stem()
        .map(|value| value.to_string_lossy().trim().to_string())
        .unwrap_or_default();
    if stem.is_empty() {
        "assets".into()
    } else {
        format!("{stem}.assets")
    }
}

pub fn directory(markdown: &Path) -> Result<PathBuf, FileError> {
    let parent = markdown
        .parent()
        .ok_or_else(|| error("markdownImageUnavailable"))?;
    Ok(parent.join(directory_name(markdown)))
}

fn candidate_names(file_name: &str) -> impl Iterator<Item = String> + '_ {
    let file_name = if file_name.trim().is_empty() {
        "image"
    } else {
        file_name
    };
    let (stem, extension) = match file_name.rsplit_once('.') {
        Some((stem, extension)) if !stem.is_empty() => (stem, Some(extension)),
        _ => (file_name, None),
    };
    std::iter::once(file_name.to_string()).chain((1..).map(move |index| match extension {
        Some(extension) => format!("{stem}-{index}.{extension}"),
        None => format!("{stem}-{index}"),
    }))
}

/// Creates the first free `name`, `name-1`, ... file without replacing any
/// existing entry, including one created concurrently by another program.
pub(super) fn create_unique(
    directory: &Path,
    file_name: &str,
) -> Result<(PathBuf, File), FileError> {
    std::fs::create_dir_all(directory).map_err(io_error)?;
    for name in candidate_names(file_name).take(10_000) {
        let path = directory.join(&name);
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => return Ok((path, file)),
            Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(io_error(error)),
        }
    }
    Err(error("markdownImageUnavailable"))
}

/// Writes a new asset; a failed write removes only the file this call created.
pub(super) fn write_new(
    directory: &Path,
    file_name: &str,
    bytes: &[u8],
) -> Result<PathBuf, FileError> {
    let (path, mut file) = create_unique(directory, file_name)?;
    if let Err(failure) = file.write_all(bytes).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = std::fs::remove_file(&path);
        return Err(io_error(failure));
    }
    Ok(path)
}

pub(super) fn copy_new(directory: &Path, source: &Path) -> Result<PathBuf, FileError> {
    let name = source
        .file_name()
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_default();
    // A file already in the asset folder is referenced directly, like the original.
    if source.parent() == Some(directory) && source.is_file() {
        return Ok(source.to_path_buf());
    }
    let mut input = File::open(source).map_err(io_error)?;
    let (path, mut file) = create_unique(directory, &name)?;
    if let Err(failure) = std::io::copy(&mut input, &mut file).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = std::fs::remove_file(&path);
        return Err(io_error(failure));
    }
    Ok(path)
}

/// Replaces an existing image only after the new content is complete.
pub(super) fn replace(path: &Path, bytes: &[u8]) -> Result<(), FileError> {
    let parent = path
        .parent()
        .ok_or_else(|| error("markdownImageUnavailable"))?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent).map_err(io_error)?;
    temporary
        .write_all(bytes)
        .and_then(|_| temporary.as_file().sync_all())
        .map_err(io_error)?;
    temporary
        .persist(path)
        .map_err(|failure| io_error(failure.error))?;
    Ok(())
}

fn encode_segment(segment: &str) -> String {
    let mut output = String::new();
    for byte in segment.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            output.push(byte as char);
        } else {
            output.push_str(&format!("%{byte:02X}"));
        }
    }
    output
}

fn escaped_alt(text: &str) -> String {
    text.replace('\\', "\\\\")
        .replace('[', "\\[")
        .replace(']', "\\]")
}

pub(super) fn markdown_reference(directory_name: &str, path: &Path) -> String {
    let file_name = path
        .file_name()
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_default();
    let stem = path
        .file_stem()
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_default();
    format!(
        "![{}]({}/{})",
        escaped_alt(&stem),
        encode_segment(directory_name),
        encode_segment(&file_name)
    )
}

pub fn relative_path(directory_name: &str, file_name: &str) -> String {
    format!(
        "{}/{}",
        encode_segment(directory_name),
        encode_segment(file_name)
    )
}

pub fn io_error(failure: std::io::Error) -> FileError {
    FileError::new(
        match failure.kind() {
            ErrorKind::PermissionDenied => "markdownImagePermissionDenied",
            ErrorKind::NotFound => "markdownImageMissing",
            _ => "markdownImageWriteFailed",
        },
        failure.to_string(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_references_follow_the_original_asset_rules() {
        assert_eq!(
            directory_name(Path::new("/d/Note One.md")),
            "Note One.assets"
        );
        assert_eq!(directory_name(Path::new("/d/.md")), ".md.assets");
        assert_eq!(
            markdown_reference("Note One.assets", Path::new("/d/a [b].png")),
            "![a \\[b\\]](Note%20One.assets/a%20%5Bb%5D.png)"
        );
        assert_eq!(
            relative_path("图.assets", "x.png"),
            "%E5%9B%BE.assets/x.png"
        );
        let names: Vec<_> = candidate_names("photo.jpg").take(3).collect();
        assert_eq!(names, ["photo.jpg", "photo-1.jpg", "photo-2.jpg"]);
        assert_eq!(candidate_names("").next().unwrap(), "image");
    }

    #[test]
    fn new_assets_never_replace_existing_files() {
        let root = tempfile::tempdir().unwrap();
        let assets = root.path().join("note.assets");
        let first = write_new(&assets, "a.png", b"one").unwrap();
        let second = write_new(&assets, "a.png", b"two").unwrap();
        assert_eq!(first.file_name().unwrap(), "a.png");
        assert_eq!(second.file_name().unwrap(), "a-1.png");
        assert_eq!(std::fs::read(first).unwrap(), b"one");
        let copied = copy_new(&assets, &second).unwrap();
        assert_eq!(copied, second, "an existing asset is referenced directly");
        replace(&second, b"three").unwrap();
        assert_eq!(std::fs::read(second).unwrap(), b"three");
    }
}
