use super::super::packages::{share_data, MAX_SHARE_BYTES};
use crate::{
    files::FileError,
    scripts::library::{self, PackageFile, StoredPlugin},
};
use cap_fs_ext::{DirExt, FollowSymlinks, MetadataExt, OpenOptionsFollowExt};
use cap_std::fs::{Dir, Metadata, OpenOptions};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use unicode_segmentation::UnicodeSegmentation;

pub(super) const RETENTION: Duration = Duration::from_secs(7 * 24 * 60 * 60);

#[derive(Clone, Debug, Deserialize, Serialize, Eq, PartialEq)]
#[serde(deny_unknown_fields)]
struct Identity {
    device: u64,
    inode: u64,
}
impl Identity {
    fn of(metadata: &Metadata) -> Self {
        Self {
            device: metadata.dev(),
            inode: metadata.ino(),
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Record {
    directory: String,
    file_name: String,
    created_at: u64,
    directory_identity: Identity,
    file_identity: Identity,
    sha256: String,
}

pub(super) struct SharedFile {
    pub path: PathBuf,
    pub file_name: String,
    /// Linux shares through this handle; elsewhere it only stays open.
    #[cfg_attr(windows, allow(dead_code))]
    pub file: std::fs::File,
}

struct Store {
    root: PathBuf,
    directory: Dir,
    identity: Identity,
    manifest: PackageFile,
    records: Vec<Record>,
}

impl Store {
    fn load(path: &Path) -> Result<Self, FileError> {
        let (root, directory) =
            library::storage_directory(path).map_err(|error| write_error(error.detail))?;
        let identity = Identity::of(&directory.dir_metadata().map_err(write_error)?);
        let (manifest, bytes) = PackageFile::open(&root.join("shares.json"))
            .map_err(|error| write_error(error.detail))?;
        let records: Vec<Record> = match bytes {
            Some(bytes) => serde_json::from_slice(&bytes).map_err(write_error)?,
            None => Vec::new(),
        };
        for record in &records {
            if !valid_record(record) {
                return Err(write_error("invalid managed share record"));
            }
        }
        Ok(Self {
            root,
            directory,
            identity,
            manifest,
            records,
        })
    }

    fn verify(&self) -> Result<(), FileError> {
        let (path, current) =
            library::storage_directory(&self.root).map_err(|error| changed(error.detail))?;
        if path != self.root
            || Identity::of(&current.dir_metadata().map_err(changed)?) != self.identity
        {
            return Err(changed("share directory changed"));
        }
        Ok(())
    }

    fn persist(&mut self) -> Result<(), FileError> {
        self.verify()?;
        let bytes = serde_json::to_vec(&self.records).map_err(write_error)?;
        self.manifest
            .write(&bytes)
            .map_err(|error| write_error(error.detail))
    }

    fn prune(&mut self, now: SystemTime) -> Result<(), FileError> {
        self.verify()?;
        let mut kept = Vec::new();
        for record in std::mem::take(&mut self.records) {
            let created = UNIX_EPOCH.checked_add(Duration::from_secs(record.created_at));
            let expired = created
                .and_then(|at| now.duration_since(at).ok())
                .is_some_and(|age| age >= RETENTION);
            if !expired || !self.remove_owned(&record).unwrap_or(false) {
                kept.push(record);
            }
        }
        self.records = kept;
        self.persist()
    }

    fn remove_owned(&self, record: &Record) -> Result<bool, FileError> {
        self.verify()?;
        let metadata = match self.directory.symlink_metadata(&record.directory) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(true),
            result => result.map_err(write_error)?,
        };
        if !metadata.is_dir()
            || linked(&metadata)
            || Identity::of(&metadata) != record.directory_identity
        {
            return Ok(false);
        }
        let directory = self
            .directory
            .open_dir_nofollow(&record.directory)
            .map_err(write_error)?;
        if Identity::of(&directory.dir_metadata().map_err(write_error)?)
            != record.directory_identity
        {
            return Ok(false);
        }
        let metadata = match directory.symlink_metadata(&record.file_name) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                let _ = self.directory.remove_dir(&record.directory);
                return Ok(true);
            }
            result => result.map_err(write_error)?,
        };
        if !ordinary(&metadata) || Identity::of(&metadata) != record.file_identity {
            return Ok(false);
        }
        let mut options = OpenOptions::new();
        options.read(true).follow(FollowSymlinks::No);
        #[cfg(unix)]
        {
            use cap_std::fs::OpenOptionsExt;
            options.custom_flags(libc::O_NONBLOCK);
        }
        let mut file = directory
            .open_with(&record.file_name, &options)
            .map_err(write_error)?;
        if Identity::of(&file.metadata().map_err(write_error)?) != record.file_identity {
            return Ok(false);
        }
        let mut bytes = Vec::new();
        (&mut file)
            .take(MAX_SHARE_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(write_error)?;
        if bytes.len() > MAX_SHARE_BYTES || digest(&bytes) != record.sha256 {
            return Ok(false);
        }
        self.verify()?;
        if Identity::of(
            &self
                .directory
                .symlink_metadata(&record.directory)
                .map_err(write_error)?,
        ) != record.directory_identity
            || Identity::of(
                &directory
                    .symlink_metadata(&record.file_name)
                    .map_err(write_error)?,
            ) != record.file_identity
        {
            return Ok(false);
        }
        directory
            .remove_file(&record.file_name)
            .map_err(write_error)?;
        // Never recursively remove a directory: a file added by anyone else stays.
        let _ = self.directory.remove_dir(&record.directory);
        Ok(true)
    }

    fn create(&mut self, plugin: &StoredPlugin, now: SystemTime) -> Result<SharedFile, FileError> {
        self.verify()?;
        let (suggested, bytes) = share_data(plugin, now)?;
        let id = uuid::Uuid::new_v4().to_string();
        let directory_name = format!("share-{id}");
        let file_name = temporary_name(&suggested, &id);
        #[cfg_attr(not(unix), allow(unused_mut))]
        let mut builder = cap_std::fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use cap_std::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        self.directory
            .create_dir_with(&directory_name, &builder)
            .map_err(write_error)?;
        let directory = self
            .directory
            .open_dir_nofollow(&directory_name)
            .map_err(write_error)?;
        let directory_identity = Identity::of(&directory.dir_metadata().map_err(write_error)?);
        let mut options = OpenOptions::new();
        options
            .create_new(true)
            .write(true)
            .read(true)
            .follow(FollowSymlinks::No);
        #[cfg(unix)]
        {
            use cap_std::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = directory
            .open_with(&file_name, &options)
            .map_err(write_error)?;
        if let Err(error) = file.write_all(&bytes).and_then(|()| file.sync_all()) {
            // Only this newly created, unpublished file can be rolled back.
            // A replacement or changed content remains untouched.
            let own = file.metadata().map(|metadata| Identity::of(&metadata));
            if let Ok(own) = own {
                let current = directory.symlink_metadata(&file_name);
                if current
                    .is_ok_and(|metadata| ordinary(&metadata) && Identity::of(&metadata) == own)
                {
                    let mut partial = Vec::new();
                    use std::io::{Seek, SeekFrom};
                    if file.seek(SeekFrom::Start(0)).is_ok()
                        && (&mut file)
                            .take(MAX_SHARE_BYTES as u64 + 1)
                            .read_to_end(&mut partial)
                            .is_ok()
                        && bytes.starts_with(&partial)
                    {
                        let _ = directory.remove_file(&file_name);
                    }
                }
            }
            let _ = self.directory.remove_dir(&directory_name);
            return Err(write_error(error));
        }
        let record = Record {
            directory: directory_name.clone(),
            file_name: file_name.clone(),
            created_at: now
                .duration_since(UNIX_EPOCH)
                .map_err(write_error)?
                .as_secs(),
            directory_identity,
            file_identity: Identity::of(&file.metadata().map_err(write_error)?),
            sha256: digest(&bytes),
        };
        self.records.push(record.clone());
        if let Err(error) = self.persist() {
            // This file has never reached a system recipient. Only our verified
            // generated item may be removed; a replaced item is preserved.
            let _ = self.remove_owned(&record);
            return Err(error);
        }
        drop(file);
        let mut read = OpenOptions::new();
        read.read(true).follow(FollowSymlinks::No);
        #[cfg(windows)]
        {
            use cap_std::fs::OpenOptionsExt;
            read.share_mode(windows_sys::Win32::Storage::FileSystem::FILE_SHARE_READ);
        }
        let file = directory
            .open_with(&file_name, &read)
            .map_err(write_error)?;
        if Identity::of(&file.metadata().map_err(changed)?) != record.file_identity {
            return Err(changed("share file replaced"));
        }
        self.verify()?;
        Ok(SharedFile {
            path: self.root.join(directory_name).join(&file_name),
            file_name,
            file: file.into_std(),
        })
    }
}

pub(super) fn prepare(
    root: &Path,
    plugin: &StoredPlugin,
    now: SystemTime,
) -> Result<SharedFile, FileError> {
    let mut store = Store::load(root)?;
    store.prune(now)?;
    store.create(plugin, now)
}
pub(super) fn cleanup(root: &Path, now: SystemTime) -> Result<(), FileError> {
    // Startup cleanup is best-effort; a missing cache does not create one.
    if !root.exists() {
        return Ok(());
    }
    Store::load(root)?.prune(now)
}
fn ordinary(meta: &Metadata) -> bool {
    meta.is_file() && !linked(meta) && meta.len() <= MAX_SHARE_BYTES as u64
}
fn linked(meta: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use cap_std::fs::MetadataExt;
        meta.is_symlink() || meta.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        meta.is_symlink()
    }
}
fn valid_record(record: &Record) -> bool {
    let valid_id = record
        .directory
        .strip_prefix("share-")
        .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok());
    valid_id
        && !record.file_name.is_empty()
        && Path::new(&record.file_name)
            .file_name()
            .is_some_and(|name| name == record.file_name.as_str())
        && record.file_name.ends_with(".nppscript")
        && record.sha256.len() == 64
        && record.sha256.bytes().all(|c| c.is_ascii_hexdigit())
}
fn temporary_name(suggested: &str, id: &str) -> String {
    let base = suggested
        .strip_suffix(".nppscript")
        .expect("suggested extension");
    let mut bytes = 0;
    let mut units = 0;
    let bounded: String = base
        .graphemes(true)
        .take_while(|part| {
            bytes += part.len();
            units += part.encode_utf16().count();
            bytes <= 230 && units <= 230
        })
        .collect();
    format!(
        "{}-{}.nppscript",
        if bounded.is_empty() {
            "script"
        } else {
            &bounded
        },
        &id[..8]
    )
}
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn write_error(error: impl ToString) -> FileError {
    FileError::new("scriptShareWrite", error.to_string())
}
fn changed(error: impl ToString) -> FileError {
    FileError::new("scriptShareChanged", error.to_string())
}

#[cfg(test)]
mod tests;
