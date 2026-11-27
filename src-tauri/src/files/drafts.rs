use super::{commands::check_window, stream::Source, FileError};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::Write,
    path::PathBuf,
    sync::Mutex,
};
use tauri::{State, WebviewWindow};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct DraftRef {
    pub token: uuid::Uuid,
    pub bytes: u64,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Contents {
    #[serde(default)]
    pub streamed: bool,
    pub text: Option<String>,
    pub draft: Option<DraftRef>,
    pub encoding: String,
    pub eol: String,
}

impl Contents {
    pub fn valid(&self) -> bool {
        let size_ok = match (&self.text, &self.draft) {
            (Some(s), None) => s.len() as u64 <= super::MAX_FILE_BYTES,
            (None, Some(d)) => d.bytes <= MAX_DRAFT,
            _ => false,
        };
        size_ok
            && super::codec::supported_encoding(&self.encoding)
            && matches!(self.eol.as_str(), "LF" | "CR" | "CRLF")
    }
}
const MAX_DRAFT: u64 = 8 * 1024 * 1024 * 1024;
struct Writing {
    file: tempfile::NamedTempFile,
    index: u64,
    bytes: u64,
}
#[derive(Default)]
struct References {
    manifest: HashSet<uuid::Uuid>,
    renderer: HashSet<uuid::Uuid>,
    seen: HashMap<uuid::Uuid, u8>,
}
pub struct Drafts {
    dir: PathBuf,
    writing: Mutex<HashMap<uuid::Uuid, Writing>>,
    references: Mutex<References>,
}
impl Drafts {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            writing: Mutex::default(),
            references: Mutex::default(),
        }
    }
    fn path(&self, id: uuid::Uuid) -> PathBuf {
        self.dir.join(format!("{id}.utf8"))
    }
    pub fn verify(&self, draft: &DraftRef) -> Result<(), FileError> {
        let m = fs::symlink_metadata(self.path(draft.token))?;
        if !m.is_file() || m.len() != draft.bytes {
            return Err(FileError::new("session", "draft content is incomplete"));
        }
        Ok(())
    }
    // Both consumers are ordered. Once both have accepted and released a revision,
    // neither queue can ask for it again; an undo gets a new snapshot token.
    pub fn retain(&self, manifest: bool, next: HashSet<uuid::Uuid>) {
        let Ok(mut refs) = self.references.lock() else {
            return;
        };
        let bit = if manifest { 1 } else { 2 };
        for id in &next {
            *refs.seen.entry(*id).or_default() |= bit;
        }
        let old = if manifest {
            std::mem::replace(&mut refs.manifest, next)
        } else {
            std::mem::replace(&mut refs.renderer, next)
        };
        for id in old {
            if refs.seen.get(&id) != Some(&3)
                || refs.manifest.contains(&id)
                || refs.renderer.contains(&id)
            {
                continue;
            }
            if fs::remove_file(self.path(id)).is_ok() {
                refs.seen.remove(&id);
            }
        }
    }
    // Only run on a new process after successfully reading its manifest. Tokens
    // used by the running renderer can still be needed by a pending recovery.
    pub fn clean_previous(&self, keep: &HashSet<uuid::Uuid>) {
        let Ok(entries) = fs::read_dir(&self.dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension() != Some(std::ffi::OsStr::new("utf8")) {
                continue;
            }
            if let Some(id) = path
                .file_stem()
                .and_then(|s| s.to_str())
                .and_then(|s| s.parse().ok())
            {
                if !keep.contains(&id) {
                    let _ = fs::remove_file(path);
                }
            }
        }
    }
}
fn unavailable() -> FileError {
    FileError::new("session", "draft writer unavailable")
}
#[tauri::command(async)]
pub fn begin_draft(
    window: WebviewWindow,
    drafts: State<'_, Drafts>,
) -> Result<uuid::Uuid, FileError> {
    check_window(&window)?;
    fs::create_dir_all(&drafts.dir)?;
    let id = uuid::Uuid::new_v4();
    let file = tempfile::NamedTempFile::new_in(&drafts.dir)?;
    drafts.writing.lock().map_err(|_| unavailable())?.insert(
        id,
        Writing {
            file,
            index: 0,
            bytes: 0,
        },
    );
    Ok(id)
}
#[tauri::command(async)]
pub fn append_draft(
    window: WebviewWindow,
    drafts: State<'_, Drafts>,
    token: uuid::Uuid,
    index: u64,
    text: String,
) -> Result<(), FileError> {
    check_window(&window)?;
    let mut lock = drafts.writing.lock().map_err(|_| unavailable())?;
    let w = lock.get_mut(&token).ok_or_else(unavailable)?;
    if index != w.index || text.len() > 8 * 1024 * 1024 || w.bytes + text.len() as u64 > MAX_DRAFT {
        return Err(FileError::new("session", "invalid draft chunk"));
    }
    w.file.write_all(text.as_bytes())?;
    w.index += 1;
    w.bytes += text.len() as u64;
    Ok(())
}
#[tauri::command(async)]
pub fn finish_draft(
    window: WebviewWindow,
    drafts: State<'_, Drafts>,
    token: uuid::Uuid,
    chunks: u64,
    commit: bool,
) -> Result<Option<DraftRef>, FileError> {
    check_window(&window)?;
    let w = drafts
        .writing
        .lock()
        .map_err(|_| unavailable())?
        .remove(&token)
        .ok_or_else(unavailable)?;
    if !commit {
        return Ok(None);
    }
    if chunks != w.index {
        return Err(unavailable());
    }
    w.file.as_file().sync_all()?;
    w.file
        .persist_noclobber(drafts.path(token))
        .map_err(|e| FileError::from(e.error))?;
    Ok(Some(DraftRef {
        token,
        bytes: w.bytes,
    }))
}
#[tauri::command(async)]
pub fn read_draft_range(
    window: WebviewWindow,
    drafts: State<'_, Drafts>,
    token: uuid::Uuid,
    offset: u64,
    length: u64,
) -> Result<tauri::ipc::Response, FileError> {
    check_window(&window)?;
    let path = drafts.path(token);
    if !fs::symlink_metadata(&path)?.is_file() {
        return Err(unavailable());
    }
    Ok(tauri::ipc::Response::new(
        Source::new(fs::File::open(path)?)?.range(offset, length)?,
    ))
}
