use super::FileError;
use serde::{Deserialize, Serialize};
use std::{fs, io::Write, path::PathBuf};

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct StoredPreferences {
    version: u8,
    retention: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotPreferences {
    pub retention: usize,
    pub warning: Option<String>,
}

pub struct Preferences {
    path: PathBuf,
    pub retention: usize,
    pub warning: Option<String>,
}

impl Preferences {
    pub fn load(path: PathBuf) -> Self {
        let loaded = (|| {
            let metadata = match fs::metadata(&path) {
                Ok(metadata) => metadata,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(5),
                Err(error) => return Err(FileError::from(error)),
            };
            if !metadata.is_file() || metadata.len() > 1024 {
                return Err(FileError::new(
                    "snapshotSettings",
                    "invalid preferences file",
                ));
            }
            let stored: StoredPreferences = serde_json::from_slice(&fs::read(&path)?)
                .map_err(|error| FileError::new("snapshotSettings", error.to_string()))?;
            if stored.version != 1 {
                return Err(FileError::new(
                    "snapshotSettings",
                    "unsupported preferences version",
                ));
            }
            Ok(stored.retention.clamp(3, 10))
        })();
        let (retention, warning) = match loaded {
            Ok(value) => (value, None),
            Err(error) => (5, Some(error.detail)),
        };
        Self {
            path,
            retention,
            warning,
        }
    }

    pub fn get(&self) -> SnapshotPreferences {
        SnapshotPreferences {
            retention: self.retention,
            warning: self.warning.clone(),
        }
    }

    pub fn set(&mut self, retention: usize) -> Result<(), FileError> {
        if !(3..=10).contains(&retention) {
            return Err(FileError::new("snapshotRetention", "expected 3 through 10"));
        }
        if let Some(warning) = &self.warning {
            // Preserve a malformed/unsupported record instead of overwriting it.
            return Err(FileError::new("snapshotSettings", warning));
        }
        let parent = self
            .path
            .parent()
            .ok_or_else(|| FileError::new("path", "missing preferences parent"))?;
        fs::create_dir_all(parent)?;
        let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
        serde_json::to_writer(
            &mut temporary,
            &StoredPreferences {
                version: 1,
                retention,
            },
        )
        .map_err(|error| FileError::new("snapshotSettings", error.to_string()))?;
        temporary.flush()?;
        temporary.as_file().sync_all()?;
        temporary
            .persist(&self.path)
            .map_err(|error| FileError::from(error.error))?;
        self.retention = retention;
        Ok(())
    }
}
