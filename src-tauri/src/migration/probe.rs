// Locate the copied macOS files at a few fixed relative paths (no recursive
// scan) and read them read-only. Links and non-regular files are refused,
// files are closed right after reading, and nothing is created or renamed in
// the source folder.
use crate::files::FileError;
use std::{
    fs,
    io::Read,
    path::{Component, Path, PathBuf},
};

/// Same bound as the script library and ordinary documents.
pub const MAX_SOURCE_BYTES: u64 = 64 * 1024 * 1024;

/// Candidate `Library` roots inside the chosen folder.
const LIBRARY_ROOTS: [&str; 4] = [
    "",
    "Data/Library",
    "Library",
    "com.yyl.notePadPlusPlusPlus/Data/Library",
];

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Role {
    Preferences,
    Scripts,
    Session,
    Pipelines,
    Bookmarks,
    Markers,
}

impl Role {
    const ALL: [Role; 6] = [
        Role::Preferences,
        Role::Scripts,
        Role::Session,
        Role::Pipelines,
        Role::Bookmarks,
        Role::Markers,
    ];

    /// Location relative to `~/Library/Containers/com.yyl.notePadPlusPlusPlus/Data/Library`.
    fn library_path(self) -> &'static str {
        match self {
            Role::Preferences => "Preferences/com.yyl.notePadPlusPlusPlus.plist",
            Role::Scripts => "Application Support/notePadPlusPlusPlus/script-plugins.json",
            Role::Session => {
                "Application Support/com.yyl.notePadPlusPlusPlus/open-tabs-session.json"
            }
            Role::Pipelines => "Application Support/notePad+++/workflow_templates.json",
            Role::Bookmarks => "Application Support/notePad+++/workspace_bookmarks.json",
            Role::Markers => "Application Support/notePad+++/workspace_line_markers.json",
        }
    }

    /// Names accepted when the files were copied flat into one folder.
    fn flat_names(self) -> &'static [&'static str] {
        match self {
            Role::Preferences => &[
                "com.yyl.notePadPlusPlusPlus.plist",
                "notePad-preferences.plist",
            ],
            Role::Scripts => &["script-plugins.json"],
            Role::Session => &["open-tabs-session.json"],
            Role::Pipelines => &["workflow_templates.json"],
            Role::Bookmarks => &["workspace_bookmarks.json"],
            Role::Markers => &["workspace_line_markers.json"],
        }
    }

    pub fn source(self) -> &'static str {
        match self {
            Role::Preferences => "preferences",
            Role::Scripts => "scripts",
            Role::Session => "session",
            Role::Pipelines | Role::Bookmarks | Role::Markers => "other",
        }
    }
}

#[derive(Debug, Default)]
pub struct Located {
    pub files: Vec<(Role, PathBuf)>,
    /// Candidate files that were links or not regular files.
    pub refused: Vec<Role>,
}

impl Located {
    pub fn get(&self, role: Role) -> Option<&Path> {
        self.files
            .iter()
            .find(|(candidate, _)| *candidate == role)
            .map(|(_, path)| path.as_path())
    }
}

enum Probe {
    Missing,
    Refused,
    Found(PathBuf),
}

/// Walk each fixed relative component without following links.
fn probe(base: &Path, relative: &str) -> Probe {
    let mut current = base.to_path_buf();
    let parts: Vec<_> = Path::new(relative).components().collect();
    for (index, part) in parts.iter().enumerate() {
        let Component::Normal(name) = part else {
            return Probe::Missing;
        };
        current.push(name);
        let metadata = match fs::symlink_metadata(&current) {
            Ok(metadata) => metadata,
            Err(_) => return Probe::Missing,
        };
        let last = index + 1 == parts.len();
        if metadata.file_type().is_symlink() {
            return if last { Probe::Refused } else { Probe::Missing };
        }
        if last {
            return if metadata.is_file() {
                Probe::Found(current)
            } else {
                Probe::Refused
            };
        }
        if !metadata.is_dir() {
            return Probe::Missing;
        }
    }
    Probe::Missing
}

pub fn locate_directory(folder: &Path) -> Located {
    let mut located = Located::default();
    for role in Role::ALL {
        let mut candidates: Vec<String> = LIBRARY_ROOTS
            .iter()
            .map(|root| {
                if root.is_empty() {
                    role.library_path().to_string()
                } else {
                    format!("{root}/{}", role.library_path())
                }
            })
            .collect();
        candidates.extend(role.flat_names().iter().map(|name| name.to_string()));
        let mut refused = false;
        for candidate in candidates {
            match probe(folder, &candidate) {
                Probe::Found(path) => {
                    located.files.push((role, path));
                    refused = false;
                    break;
                }
                Probe::Refused => refused = true,
                Probe::Missing => {}
            }
        }
        if refused {
            located.refused.push(role);
        }
    }
    located
}

/// A single chosen file: recognized by name, then (for other JSON) by shape.
pub fn locate_file(path: &Path) -> Result<Located, FileError> {
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    let lower = name.to_ascii_lowercase();
    let role = if lower.ends_with(".plist") {
        Some(Role::Preferences)
    } else {
        Role::ALL
            .into_iter()
            .find(|role| role.flat_names().contains(&name))
    };
    let role = match role {
        Some(role) => role,
        None if lower.ends_with(".json") => {
            let value: serde_json::Value =
                serde_json::from_slice(&read_limited(path)?).map_err(|_| unsupported())?;
            if value.is_array() {
                Role::Scripts
            } else if value.get("items").is_some_and(|items| items.is_array()) {
                Role::Session
            } else {
                return Err(unsupported());
            }
        }
        None => return Err(unsupported()),
    };
    let metadata = fs::symlink_metadata(path).map_err(FileError::from)?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Ok(Located {
            files: Vec::new(),
            refused: vec![role],
        });
    }
    Ok(Located {
        files: vec![(role, path.to_path_buf())],
        refused: Vec::new(),
    })
}

fn unsupported() -> FileError {
    FileError::new("macImportUnsupportedFile", "unrecognized macOS data file")
}

/// Read one located file into memory and close it immediately.
pub fn read_limited(path: &Path) -> Result<Vec<u8>, FileError> {
    let metadata = fs::symlink_metadata(path).map_err(FileError::from)?;
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err(FileError::new("macImportLink", "regular file required"));
    }
    if metadata.len() > MAX_SOURCE_BYTES {
        return Err(FileError::new("macImportTooLarge", "file exceeds 64 MiB"));
    }
    let file = fs::File::open(path).map_err(FileError::from)?;
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.take(MAX_SOURCE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(FileError::from)?;
    if bytes.len() as u64 > MAX_SOURCE_BYTES {
        return Err(FileError::new("macImportTooLarge", "file exceeds 64 MiB"));
    }
    Ok(bytes)
}
