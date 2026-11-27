use super::{FileError, MAX_FILE_BYTES, MAX_OPEN_DOCUMENTS};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{Read, Write},
    path::PathBuf,
    sync::Mutex,
};

// Two copies of every draft (current and saved), allowing JSON escaping.
const MAX_SESSION_JSON_BYTES: u64 =
    MAX_FILE_BYTES * MAX_OPEN_DOCUMENTS as u64 * 2 * 6 + 1024 * 1024;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum StoredTab {
    Draft {
        path: Option<PathBuf>,
        name: String,
        pinned: bool,
        version: Option<String>,
        bom: bool,
        contents: super::drafts::Contents,
    },
    File {
        path: PathBuf,
        name: String,
        pinned: bool,
    },
    Untitled {
        name: String,
        text: String,
        #[serde(rename = "savedText")]
        saved_text: String,
        encoding: String,
        eol: String,
        pinned: bool,
    },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredSession {
    pub version: u32,
    pub active_index: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tab_ids: Vec<String>,
    pub items: Vec<StoredTab>,
}

impl StoredSession {
    pub fn validate(&self) -> Result<(), FileError> {
        if self.version != 1 || self.items.len() > MAX_OPEN_DOCUMENTS {
            return Err(FileError::new(
                "session",
                "unsupported session version or tab count",
            ));
        }
        for item in &self.items {
            if matches!(item, StoredTab::Draft {contents,..} if !contents.valid()) {
                return Err(FileError::new("session", "invalid draft"));
            }
            if let StoredTab::Untitled {
                text,
                saved_text,
                encoding,
                eol,
                ..
            } = item
            {
                if text.len() as u64 > MAX_FILE_BYTES || saved_text.len() as u64 > MAX_FILE_BYTES {
                    return Err(FileError::new("tooLarge", "draft exceeds 64 MiB"));
                }
                if !matches!(eol.as_str(), "LF" | "CRLF" | "CR")
                    || !super::codec::supported_encoding(encoding)
                {
                    return Err(FileError::new(
                        "session",
                        "invalid draft encoding or line ending",
                    ));
                }
            }
        }
        Ok(())
    }
}

pub struct SessionStore {
    path: PathBuf,
    pub loaded: Option<StoredSession>,
    pub warning: Option<String>,
    pub restored: bool,
    writable: bool,
}

pub struct OpenTabsSession(pub Mutex<SessionStore>);

impl SessionStore {
    pub fn load(path: PathBuf) -> Self {
        let mut store = Self {
            path,
            loaded: None,
            warning: None,
            restored: false,
            writable: true,
        };
        let result = (|| -> Result<Option<StoredSession>, FileError> {
            let mut options = fs::OpenOptions::new();
            options.read(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.custom_flags(libc::O_NONBLOCK);
            }
            let file = match options.open(&store.path) {
                Ok(file) => file,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
                Err(error) => return Err(error.into()),
            };
            let metadata = file.metadata()?;
            if !metadata.is_file() || metadata.len() > MAX_SESSION_JSON_BYTES {
                return Err(FileError::new("session", "invalid session file"));
            }
            let session: StoredSession = serde_json::from_reader(std::io::BufReader::new(
                file.take(MAX_SESSION_JSON_BYTES + 1),
            ))
            .map_err(|error| FileError::new("session", error.to_string()))?;
            session.validate()?;
            Ok(Some(session))
        })();
        match result {
            Ok(session) => store.loaded = session,
            Err(error) => {
                store.warning = Some(error.detail);
                store.writable = false;
            }
        }
        store
    }

    pub fn save(&mut self, session: &StoredSession) -> Result<(), FileError> {
        if !self.restored || !self.writable {
            return Err(FileError::new(
                "session",
                "previous session was not restored or could not be read; original record retained",
            ));
        }
        session.validate()?;
        let parent = self
            .path
            .parent()
            .ok_or_else(|| FileError::new("session", "missing session directory"))?;
        fs::create_dir_all(parent)?;
        let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
        serde_json::to_writer(&mut temporary, session)
            .map_err(|error| FileError::new("session", error.to_string()))?;
        temporary.flush()?;
        temporary.as_file().sync_all()?;
        temporary
            .persist(&self.path)
            .map_err(|error| FileError::from(error.error))?;
        self.warning = None;
        Ok(())
    }
}
