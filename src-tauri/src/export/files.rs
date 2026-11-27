use crate::files::FileError;
use std::{io::Write, path::Path};

/// The chosen file is replaced only after the new content is complete.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), FileError> {
    let failed = |error: std::io::Error| FileError::new("exportFailed", error.to_string());
    let parent = path
        .parent()
        .ok_or_else(|| FileError::new("exportFailed", ""))?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent).map_err(failed)?;
    temporary
        .write_all(bytes)
        .and_then(|_| temporary.as_file().sync_all())
        .map_err(failed)?;
    temporary
        .persist(path)
        .map_err(|error| failed(error.error))?;
    Ok(())
}

/// `name.md` -> `name.<extension>`, like `deletingPathExtension` + extension.
pub fn suggested_name(title: &str, extension: &str) -> String {
    let stem = match title.rsplit_once('.') {
        Some((stem, _)) if !stem.is_empty() => stem,
        _ => title,
    };
    let stem = if stem.trim().is_empty() {
        "Untitled"
    } else {
        stem
    };
    format!("{stem}.{extension}")
}

#[cfg(test)]
mod tests {
    #[test]
    fn suggested_names_replace_the_extension() {
        assert_eq!(super::suggested_name("notes.md", "html"), "notes.html");
        assert_eq!(super::suggested_name("Untitled-1", "pdf"), "Untitled-1.pdf");
        assert_eq!(super::suggested_name(".env", "png"), ".env.png");
    }
}
