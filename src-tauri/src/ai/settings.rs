// Fixed main AISettingsStore (AIProvider.swift 290-425): Base URL, model and
// translation target live in a settings file; the API key only in the system
// credential store (Keychain, Credential Manager, Secret Service). When that
// store is unavailable the key is kept for this session only, never on disk.
use super::catalog::{sanitize_base_url, DEFAULT_BASE_URL, DEFAULT_MODEL};
use serde::{Deserialize, Serialize};
use std::{path::PathBuf, sync::Mutex};

pub(crate) const KEY_ACCOUNT: &str = "notePadPlusPlusPlus.aiApiKey";
const DEFAULT_TRANSLATE_TARGET: &str = "Chinese (Simplified)";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct StoredSettings {
    pub base_url: String,
    pub model: String,
    pub translate_target: String,
}

impl Default for StoredSettings {
    fn default() -> Self {
        Self {
            base_url: DEFAULT_BASE_URL.into(),
            model: DEFAULT_MODEL.into(),
            translate_target: DEFAULT_TRANSLATE_TARGET.into(),
        }
    }
}

/// Where the key is held.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum KeyStorage {
    System,
    Session,
}

pub(crate) trait SecretStore: Send + Sync {
    fn read(&self) -> Result<Option<String>, String>;
    fn write(&self, value: &str) -> Result<(), String>;
    fn delete(&self) -> Result<(), String>;
}

pub(crate) struct SystemSecretStore {
    service: String,
}

impl SystemSecretStore {
    pub(crate) fn new(service: &str) -> Self {
        Self {
            service: service.to_string(),
        }
    }
    fn entry(&self) -> Result<keyring::Entry, String> {
        keyring::Entry::new(&self.service, KEY_ACCOUNT).map_err(|error| error.to_string())
    }
}

impl SecretStore for SystemSecretStore {
    fn read(&self) -> Result<Option<String>, String> {
        match self.entry()?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    }
    fn write(&self, value: &str) -> Result<(), String> {
        self.entry()?
            .set_password(value)
            .map_err(|error| error.to_string())
    }
    fn delete(&self) -> Result<(), String> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(error.to_string()),
        }
    }
}

struct KeyState {
    loaded: bool,
    value: String,
    storage: KeyStorage,
}

pub(crate) struct AiSettingsStore {
    path: Option<PathBuf>,
    settings: Mutex<StoredSettings>,
    secrets: Box<dyn SecretStore>,
    key: Mutex<KeyState>,
}

/// `hasKey` like the original: the key trimmed of spaces and tabs is not empty.
pub(crate) fn usable_key(key: &str) -> Option<&str> {
    let key = key.trim_matches([' ', '\t']);
    (!key.is_empty()).then_some(key)
}

impl AiSettingsStore {
    pub(crate) fn load(path: Option<PathBuf>, secrets: Box<dyn SecretStore>) -> Self {
        let settings = path
            .as_ref()
            .and_then(|path| std::fs::read(path).ok())
            .and_then(|bytes| serde_json::from_slice::<StoredSettings>(&bytes).ok())
            .map(|mut settings| {
                settings.base_url = sanitize_base_url(&settings.base_url);
                settings
            })
            .unwrap_or_default();
        Self {
            path,
            settings: Mutex::new(settings),
            secrets,
            key: Mutex::new(KeyState {
                loaded: false,
                value: String::new(),
                storage: KeyStorage::System,
            }),
        }
    }

    pub(crate) fn settings(&self) -> StoredSettings {
        self.settings
            .lock()
            .map(|value| value.clone())
            .unwrap_or_default()
    }

    /// Applies the given fields; the file is replaced atomically.
    pub(crate) fn update(
        &self,
        base_url: Option<String>,
        model: Option<String>,
        translate_target: Option<String>,
    ) -> Result<StoredSettings, String> {
        let mut settings = self
            .settings
            .lock()
            .map_err(|_| "settings unavailable".to_string())?;
        let mut next = settings.clone();
        if let Some(value) = base_url {
            next.base_url = sanitize_base_url(&value);
        }
        if let Some(value) = model {
            next.model = value.trim_matches([' ', '\t']).to_string();
        }
        if let Some(value) = translate_target {
            next.translate_target = value.trim().to_string();
        }
        if let Some(path) = &self.path {
            let bytes = serde_json::to_vec_pretty(&next).map_err(|error| error.to_string())?;
            write_atomic(path, &bytes)?;
        }
        *settings = next.clone();
        Ok(next)
    }

    fn with_key<T>(&self, action: impl FnOnce(&mut KeyState) -> T) -> T {
        let mut state = self
            .key
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if !state.loaded {
            state.loaded = true;
            match self.secrets.read() {
                Ok(value) => state.value = value.unwrap_or_default(),
                // An unreadable store leaves no key; saving will report it.
                Err(_) => state.value.clear(),
            }
        }
        action(&mut state)
    }

    pub(crate) fn key(&self) -> String {
        self.with_key(|state| state.value.clone())
    }

    pub(crate) fn key_status(&self) -> (bool, KeyStorage) {
        self.with_key(|state| (usable_key(&state.value).is_some(), state.storage))
    }

    /// Saves (or with an empty value deletes) the key. When the system store
    /// fails, the key stays in memory and the storage is reported as Session.
    pub(crate) fn set_key(&self, value: &str) -> KeyStorage {
        self.with_key(|state| {
            let result = if value.is_empty() {
                self.secrets.delete()
            } else {
                self.secrets.write(value)
            };
            state.value = value.to_string();
            state.storage = if result.is_err() && !value.is_empty() {
                KeyStorage::Session
            } else {
                KeyStorage::System
            };
            state.storage
        })
    }
}

fn write_atomic(path: &PathBuf, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    let parent = path.parent().ok_or("settings folder unavailable")?;
    std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let mut file = tempfile::NamedTempFile::new_in(parent).map_err(|error| error.to_string())?;
    file.write_all(bytes).map_err(|error| error.to_string())?;
    file.persist(path)
        .map_err(|error| error.error.to_string())?;
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::sync::Arc;

    #[derive(Default)]
    pub(crate) struct MemorySecrets {
        pub value: Mutex<Option<String>>,
        pub fail: bool,
        pub writes: Mutex<u32>,
    }

    impl SecretStore for Arc<MemorySecrets> {
        fn read(&self) -> Result<Option<String>, String> {
            if self.fail {
                return Err("no keyring".into());
            }
            Ok(self.value.lock().unwrap().clone())
        }
        fn write(&self, value: &str) -> Result<(), String> {
            if self.fail {
                return Err("no keyring".into());
            }
            *self.writes.lock().unwrap() += 1;
            *self.value.lock().unwrap() = Some(value.to_string());
            Ok(())
        }
        fn delete(&self) -> Result<(), String> {
            if self.fail {
                return Err("no keyring".into());
            }
            *self.value.lock().unwrap() = None;
            Ok(())
        }
    }

    #[test]
    fn settings_persist_without_the_key_and_keys_use_the_secret_store() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("ai-settings.json");
        let secrets = Arc::new(MemorySecrets::default());
        let store = AiSettingsStore::load(Some(path.clone()), Box::new(secrets.clone()));
        assert_eq!(store.settings(), StoredSettings::default());
        store
            .update(
                Some("\n https://api.deepseek.com \nsecond".into()),
                Some(" deepseek-v4-flash\t".into()),
                None,
            )
            .unwrap();
        assert_eq!(store.set_key("sk-test"), KeyStorage::System);
        let file = std::fs::read_to_string(&path).unwrap();
        assert!(file.contains("https://api.deepseek.com") && file.contains("deepseek-v4-flash"));
        assert!(
            !file.contains("sk-test"),
            "the key never reaches the settings file"
        );
        assert_eq!(secrets.value.lock().unwrap().as_deref(), Some("sk-test"));

        let reloaded = AiSettingsStore::load(Some(path), Box::new(secrets.clone()));
        assert_eq!(reloaded.settings().base_url, "https://api.deepseek.com");
        assert_eq!(reloaded.key_status(), (true, KeyStorage::System));
        reloaded.set_key("");
        assert!(secrets.value.lock().unwrap().is_none());
        assert!(!reloaded.key_status().0);
        assert_eq!(usable_key(" \t "), None);
        assert_eq!(usable_key(" sk \t"), Some("sk"));
    }

    #[test]
    fn an_unavailable_credential_store_keeps_the_key_for_this_session_only() {
        let secrets = Arc::new(MemorySecrets {
            fail: true,
            ..Default::default()
        });
        let store = AiSettingsStore::load(None, Box::new(secrets));
        assert_eq!(store.key_status(), (false, KeyStorage::System));
        assert_eq!(store.set_key("sk-session"), KeyStorage::Session);
        assert_eq!(store.key_status(), (true, KeyStorage::Session));
        assert_eq!(store.key(), "sk-session");
    }
}
