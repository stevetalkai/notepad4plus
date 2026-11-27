use super::{codec, FileError, FileRecord, MAX_FILE_BYTES};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
};

pub(super) fn version(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub(super) fn bounded_read(path: &Path) -> Result<Vec<u8>, FileError> {
    if !fs::metadata(path)?.is_file() {
        return Err(FileError::new("notFile", path.to_string_lossy()));
    }
    let mut options = OpenOptions::new();
    options.read(true);
    // Avoid blocking if an ordinary file is replaced with a FIFO before opening.
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NONBLOCK);
    }
    let file = options.open(path)?;
    let metadata = file.metadata()?;
    if !metadata.is_file() {
        return Err(FileError::new("notFile", path.to_string_lossy()));
    }
    if metadata.len() > MAX_FILE_BYTES {
        return Err(FileError::new("tooLarge", path.to_string_lossy()));
    }
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.take(MAX_FILE_BYTES + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(FileError::new("tooLarge", path.to_string_lossy()));
    }
    Ok(bytes)
}

pub fn destination(path: &Path) -> Result<PathBuf, FileError> {
    if path.exists() {
        return Ok(path.canonicalize()?);
    }
    let parent = path
        .parent()
        .ok_or_else(|| FileError::new("path", "missing parent"))?;
    let name = path
        .file_name()
        .ok_or_else(|| FileError::new("path", "missing filename"))?;
    Ok(parent.canonicalize()?.join(name))
}

pub fn read_document(
    path: &Path,
    encoding: Option<&str>,
) -> Result<(FileRecord, String), FileError> {
    let path = path.canonicalize()?;
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NONBLOCK);
    }
    let file = options.open(&path)?;
    super::stream::from_file(path, file, encoding)
}

// External launch arguments have not passed a user file picker. Read original
// path components without following links, then reuse the document codec/version.
pub(crate) fn read_external_document(
    path: &Path,
    encoding: Option<&str>,
) -> Result<(FileRecord, String), FileError> {
    let (path, file) = crate::external_open::read::open_document(path)?;
    super::stream::from_file(path, file, encoding)
}

pub(super) fn document_from_bytes(
    path: PathBuf,
    bytes: &[u8],
    encoding: Option<&str>,
) -> Result<(FileRecord, String), FileError> {
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(FileError::new("tooLarge", path.to_string_lossy()));
    }
    let name = || {
        path.file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned()
    };
    if super::preview_only::is_unsupported(&path) {
        return Err(FileError::new("unsupportedOpenFileType", name()));
    }
    // A view-only image keeps its byte version for external-change checks.
    let decoded = if super::preview_only::is_preview_only(&path) {
        codec::Decoded {
            text: String::new(),
            encoding: "utf-8".into(),
            bom: false,
        }
    } else {
        codec::decode(bytes, encoding)?
    };
    Ok((
        FileRecord {
            path_uncertain: false,
            path_uncertain_code: "workspaceRenameIncomplete",
            path,
            encoding: decoded.encoding,
            bom: decoded.bom,
            version: version(bytes),
            stream: None,
            saved_text: decoded.text.as_str().into(),
        },
        decoded.text,
    ))
}

fn read_existing(path: &Path) -> Result<Option<Vec<u8>>, FileError> {
    match fs::metadata(path) {
        Ok(_) => Ok(Some(bounded_read(path)?)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

pub fn current_version(path: &Path) -> Result<Option<String>, FileError> {
    if let Ok(meta) = fs::metadata(path) {
        if meta.len() > super::stream::MAX_BYTES {
            return Err(FileError::new("documentTooLarge", path.to_string_lossy()));
        }
        if super::stream::uses_stream(path, meta.len()) {
            return Ok(Some(super::stream::stamp(&meta)?));
        }
    }
    Ok(read_existing(path)?.map(|bytes| version(&bytes)))
}

#[derive(Debug)]
pub struct Written {
    pub version: String,
    pub bom: bool,
}

pub fn write_document(
    path: &Path,
    text: &str,
    encoding: &str,
    expected: Option<&str>,
) -> Result<Written, FileError> {
    write_document_with_before_commit(path, text, encoding, expected, |_, _| Ok(()))
}

pub fn write_document_with_before_commit(
    path: &Path,
    text: &str,
    encoding: &str,
    expected: Option<&str>,
    before_commit: impl FnOnce(&[u8], bool) -> Result<(), FileError>,
) -> Result<Written, FileError> {
    let original = read_existing(path)?;
    let original_version = match &original {
        Some(bytes) if super::stream::uses_stream(path, bytes.len() as u64) => {
            current_version(path)?
        }
        Some(bytes) => Some(version(bytes)),
        None => None,
    };
    if original_version.as_deref() != expected {
        return Err(FileError::new("externalChange", path.to_string_lossy()));
    }
    // Match main: existing destinations retain their matching marker;
    // new UTF-16 files have a marker, new UTF-8 files do not.
    let bom = original
        .as_ref()
        .map_or(encoding.starts_with("utf-16"), |bytes| {
            codec::has_bom(bytes, encoding)
        });
    let bytes = codec::encode(text, encoding, bom)?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(FileError::new("tooLarge", path.to_string_lossy()));
    }
    let permissions = match fs::metadata(path) {
        Ok(metadata) if metadata.permissions().readonly() => {
            return Err(FileError::new("readOnly", path.to_string_lossy()));
        }
        Ok(metadata) => Some(metadata.permissions()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(error.into()),
    };
    let parent = path
        .parent()
        .ok_or_else(|| FileError::new("path", "missing parent"))?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
    temporary.write_all(&bytes)?;
    if let Some(permissions) = permissions {
        temporary.as_file().set_permissions(permissions)?;
    }
    temporary.as_file().sync_all()?;
    // Recheck after writing the temporary file, before replacing the original.
    if current_version(path)?.as_deref() != expected {
        return Err(FileError::new("externalChange", path.to_string_lossy()));
    }
    before_commit(&bytes, bom)?;
    // Creating a history copy can take time; never replace a newer external edit.
    if current_version(path)?.as_deref() != expected {
        return Err(FileError::new("externalChange", path.to_string_lossy()));
    }
    if expected.is_none() {
        temporary.persist_noclobber(path)
    } else {
        temporary.persist(path)
    }
    .map_err(|error| FileError::from(error.error))?;
    Ok(Written {
        version: if super::stream::uses_stream(path, bytes.len() as u64) {
            super::stream::stamp(&fs::metadata(path)?)?
        } else {
            version(&bytes)
        },
        bom,
    })
}
