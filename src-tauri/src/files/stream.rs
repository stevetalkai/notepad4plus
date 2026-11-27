use super::{
    codec, commands::check_window, disk_state::DiskState, preview_only, storage, FileError,
    FileRecord, FileSessions, MAX_FILE_BYTES,
};
use std::{
    fs::{File, Metadata},
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::{ipc::Response, Manager, State, WebviewWindow};

const MIB: u64 = 1024 * 1024;
pub const MAX_BYTES: u64 = 2 * 1024 * MIB;
const RANGE_BYTES: u64 = 4 * MIB;

pub fn uses_stream(path: &Path, bytes: u64) -> bool {
    !preview_only::is_preview_only(path)
        && !preview_only::is_unsupported(path)
        && (bytes > 32 * MIB
            || bytes >= 16 * MIB
                && path
                    .extension()
                    .is_some_and(|x| x.eq_ignore_ascii_case("log")))
}

pub fn stamp(meta: &Metadata) -> Result<String, FileError> {
    let modified = meta
        .modified()?
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    #[cfg(unix)]
    let identity = {
        use std::os::unix::fs::MetadataExt;
        format!(
            "{}-{}-{}-{}",
            meta.dev(),
            meta.ino(),
            meta.ctime(),
            meta.ctime_nsec()
        )
    };
    #[cfg(windows)]
    let identity = {
        use std::os::windows::fs::MetadataExt;
        format!("{}-{}", meta.creation_time(), meta.last_write_time())
    };
    Ok(format!("stream-{}-{modified}-{identity}", meta.len()))
}

#[derive(Clone, Debug)]
pub struct Source {
    file: Arc<Mutex<File>>,
    pub bytes: u64,
    pub version: String,
}
impl Source {
    pub fn new(file: File) -> Result<Self, FileError> {
        let meta = file.metadata()?;
        Ok(Self {
            bytes: meta.len(),
            version: stamp(&meta)?,
            file: Arc::new(Mutex::new(file)),
        })
    }
    pub fn range(&self, offset: u64, length: u64) -> Result<Vec<u8>, FileError> {
        if length == 0
            || length > RANGE_BYTES
            || offset
                .checked_add(length)
                .is_none_or(|end| end > self.bytes)
        {
            return Err(FileError::new("state", "invalid document range"));
        }
        let mut file = self
            .file
            .lock()
            .map_err(|_| FileError::new("state", "document unavailable"))?;
        let check = |f: &File| -> Result<(), FileError> {
            if stamp(&f.metadata()?)? != self.version {
                return Err(FileError::new(
                    "externalChange",
                    "file changed while reading",
                ));
            }
            Ok(())
        };
        check(&file)?;
        file.seek(SeekFrom::Start(offset))?;
        let mut bytes = vec![0; length as usize];
        file.read_exact(&mut bytes)?;
        check(&file)?;
        Ok(bytes)
    }
}
pub(crate) fn read_bounded(input: impl Read, max: u64) -> Result<Vec<u8>, FileError> {
    let mut bytes = Vec::new();
    input.take(max + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > max {
        return Err(FileError::new("tooLarge", "file exceeds byte limit"));
    }
    Ok(bytes)
}

fn encoding(file: &mut File, forced: Option<&str>) -> Result<(String, bool), FileError> {
    let mut sample = vec![0; 256 * 1024];
    let count = file.read(&mut sample)?;
    let prefix = &sample[..count];
    if let Some(id) = forced {
        if !codec::supported_encoding(id) && id != "ascii" {
            return Err(FileError::new("encoding", id));
        }
        return Ok((id.into(), codec::has_bom(prefix, id)));
    }
    for id in ["utf-8", "utf-16le", "utf-16be"] {
        if codec::has_bom(prefix, id) {
            return Ok((id.into(), true));
        }
    }
    if let Some(id) = codec::likely_utf16(prefix) {
        return Ok((id.into(), false));
    }
    let mut bytes = count;
    // ASCII headers are common in legacy logs. Look for actual encoding evidence.
    loop {
        let chunk = &sample[..bytes];
        if chunk.contains(&0) {
            return Err(FileError::new("binary", "NUL byte in text"));
        }
        if !chunk.is_ascii() {
            let utf8 = std::str::from_utf8(chunk)
                .err()
                .is_none_or(|e| e.error_len().is_none());
            return Ok((
                if utf8 {
                    "utf-8"
                } else {
                    codec::guess_legacy(chunk)
                }
                .into(),
                false,
            ));
        }
        bytes = file.read(&mut sample)?;
        if bytes == 0 {
            return Ok(("utf-8".into(), false));
        }
    }
}

pub(crate) fn from_file(
    path: PathBuf,
    mut file: File,
    forced: Option<&str>,
) -> Result<(FileRecord, String), FileError> {
    let meta = file.metadata()?;
    if !meta.is_file() {
        return Err(FileError::new("notFile", path.to_string_lossy()));
    }
    if meta.len() > MAX_BYTES {
        return Err(FileError::new("documentTooLarge", path.to_string_lossy()));
    }
    if !uses_stream(&path, meta.len()) {
        if meta.len() > MAX_FILE_BYTES {
            return Err(FileError::new("tooLarge", path.to_string_lossy()));
        }
        let bytes = read_bounded(file, MAX_FILE_BYTES)?;
        return storage::document_from_bytes(path, &bytes, forced);
    }
    let initial = stamp(&meta)?;
    let (encoding, bom) = encoding(&mut file, forced)?;
    let source = Source::new(file)?;
    if initial != source.version {
        return Err(FileError::new("externalChange", path.to_string_lossy()));
    }
    Ok((
        FileRecord {
            path,
            encoding,
            bom,
            version: initial,
            saved_text: "".into(),
            stream: Some(source),
            path_uncertain: false,
            path_uncertain_code: "workspaceRenameIncomplete",
        },
        String::new(),
    ))
}

#[tauri::command(async)]
pub fn read_document_range(
    window: WebviewWindow,
    files: State<'_, FileSessions>,
    id: String,
    version: String,
    offset: u64,
    length: u64,
    ticket: Option<String>,
) -> Result<Response, FileError> {
    check_window(&window)?;
    let source = if let Some(ticket) = ticket {
        window
            .state::<DiskState>()
            .0
            .lock()
            .map_err(|_| FileError::new("state", "disk state unavailable"))?
            .previews
            .get(&id)
            .filter(|p| p.ticket == ticket && p.loaded.version == version)
            .and_then(|p| p.loaded.stream.clone())
    } else {
        files
            .0
            .lock()
            .map_err(|_| FileError::new("state", "document unavailable"))?
            .get(&id)
            .filter(|r| r.version == version && !r.path_uncertain)
            .and_then(|r| r.stream.clone())
    }
    .ok_or_else(|| FileError::new("documentChanged", &id))?;
    Ok(Response::new(source.range(offset, length)?))
}
