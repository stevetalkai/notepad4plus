use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
};

const MAX_RECENT: usize = 10;

#[derive(Clone, Serialize, Deserialize)]
pub struct RecentDocument {
    pub id: String,
    pub path: PathBuf,
    pub name: String,
}

#[derive(Serialize)]
pub struct RecentResult {
    pub documents: Vec<RecentDocument>,
    pub warning: Option<String>,
}

pub struct RecentStore {
    path: PathBuf,
    documents: Vec<RecentDocument>,
    warning: Option<String>,
    readable: bool,
}

pub struct RecentFiles(pub Mutex<RecentStore>);

impl RecentStore {
    pub fn load(path: PathBuf) -> Self {
        let mut store = Self {
            path,
            documents: vec![],
            warning: None,
            readable: true,
        };
        let loaded = match fs::read(&store.path) {
            Ok(bytes) => serde_json::from_slice::<Vec<RecentDocument>>(&bytes)
                .map_err(|error| error.to_string()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
            Err(error) => Err(error.to_string()),
        };
        match loaded {
            Ok(documents) => {
                for document in documents {
                    if !store
                        .documents
                        .iter()
                        .any(|previous| previous.path == document.path)
                    {
                        store.documents.push(document);
                    }
                    if store.documents.len() == MAX_RECENT {
                        break;
                    }
                }
            }
            Err(error) => {
                store.warning = Some(error);
                store.readable = false;
            }
        }
        store
    }

    fn persist(&mut self) {
        if !self.readable {
            return;
        } // Preserve unreadable configuration until the user explicitly clears it.
        let result = (|| -> Result<(), Box<dyn std::error::Error>> {
            let parent = self.path.parent().ok_or("missing recent-file directory")?;
            fs::create_dir_all(parent)?;
            let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
            serde_json::to_writer(&mut temporary, &self.documents)?;
            temporary.flush()?;
            temporary.as_file().sync_all()?;
            temporary.persist(&self.path)?;
            Ok(())
        })();
        self.warning = result.err().map(|error| error.to_string());
    }

    pub fn add(&mut self, path: &Path) {
        let existing = self
            .documents
            .iter()
            .find(|document| document.path == path)
            .cloned();
        self.documents.retain(|document| document.path != path);
        self.documents.insert(
            0,
            existing.unwrap_or_else(|| RecentDocument {
                id: uuid::Uuid::new_v4().to_string(),
                path: path.into(),
                name: path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned(),
            }),
        );
        self.documents.truncate(MAX_RECENT);
        self.persist();
    }

    pub fn get(&self, id: &str) -> Option<PathBuf> {
        self.documents
            .iter()
            .find(|document| document.id == id)
            .map(|document| document.path.clone())
    }

    pub fn list(&self) -> RecentResult {
        RecentResult {
            documents: self.documents.clone(),
            warning: self.warning.clone(),
        }
    }

    pub fn clear(&mut self) {
        self.documents.clear();
        self.readable = true;
        self.persist();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recent_files_are_deduplicated_limited_and_persisted_without_deleting_documents() {
        let folder = tempfile::tempdir().unwrap();
        let config = folder.path().join("config/recent.json");
        let mut store = RecentStore::load(config.clone());
        let files: Vec<_> = (0..12)
            .map(|index| folder.path().join(format!("{index}.txt")))
            .collect();
        for file in &files {
            fs::write(file, "中文").unwrap();
            store.add(file);
        }
        let id = store.list().documents[3].id.clone();
        store.add(&files[8]);
        assert_eq!(store.list().documents.len(), 10);
        assert_eq!(store.list().documents[0].id, id);
        let mut reloaded = RecentStore::load(config);
        assert_eq!(reloaded.get(&id), Some(files[8].clone()));
        assert_eq!(reloaded.get("untrusted path"), None);
        reloaded.clear();
        assert!(reloaded.list().documents.is_empty());
        assert!(files
            .iter()
            .all(|file| fs::read_to_string(file).unwrap() == "中文"));
    }

    #[test]
    fn unreadable_history_is_preserved_and_reported_until_explicit_clear() {
        let folder = tempfile::tempdir().unwrap();
        let config = folder.path().join("recent.json");
        fs::write(&config, "corrupt history").unwrap();
        let mut store = RecentStore::load(config.clone());
        store.add(&folder.path().join("file.txt"));
        assert!(store.list().warning.is_some());
        assert_eq!(fs::read_to_string(&config).unwrap(), "corrupt history");
        store.clear();
        assert!(RecentStore::load(config).list().warning.is_none());
    }
}
