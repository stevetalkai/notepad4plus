// A small store-level marker bridges the final manifest -> empty UUID directory
// removal. It binds its own inode, the exact original run and final manifest.
use super::{
    paths::{self, Identity},
    rename_paths,
    replace_backup_manifest::stream_regular,
    replace_backup_store::{corrupt, PreparedReplaceRun, ReplaceBackupStore},
    replace_history_active::{is_active, ActiveRunGuard},
    replace_history_cleanup_state::CleanupState,
    replace_history_list::safe_warning,
    replace_history_prune::remove_empty_directory,
    replace_native_path::{NativePath, StoredNode},
    replace_write_platform::{remove_temporary, temp_options},
    search_read::{cancelled, verify_scope},
    search_scope::SearchScope,
};
use crate::files::FileError;
use cap_std::fs::{Dir, Metadata};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, ffi::OsStr, io::Write, path::Path, sync::atomic::AtomicBool};

const MARKER_LIMIT: u64 = 1_000_000;
type RecoveredMarkers = (usize, Vec<FileError>, HashSet<String>);
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FinalMarker {
    schema_version: u8,
    run_id: String,
    root_native_path: NativePath,
    root_identity: Identity,
    storage_identity: Identity,
    run_node: StoredNode,
    manifest_node: StoredNode,
    manifest_sha256: String,
    marker_identity: Identity,
}

fn marker_name(id: &str) -> String {
    format!(".cleanup-{id}.json")
}
fn marker_id(name: &OsStr) -> Option<&str> {
    let id = name
        .to_str()?
        .strip_prefix(".cleanup-")?
        .strip_suffix(".json")?;
    super::replace_backup_store::valid_id(id).then_some(id)
}

fn read_marker(
    store: &Dir,
    name: &OsStr,
    cancel: &AtomicBool,
) -> Result<(FinalMarker, String, Metadata), FileError> {
    let mut bytes = vec![];
    let (digest, metadata) = stream_regular(store, name, MARKER_LIMIT, Some(cancel), |chunk| {
        bytes.extend_from_slice(chunk)
    })?;
    let marker: FinalMarker =
        serde_json::from_slice(&bytes).map_err(|_| corrupt("cleanup marker malformed"))?;
    let run = marker.run_node.to_node()?;
    let manifest = marker.manifest_node.to_node()?;
    if marker.schema_version != 1
        || marker_id(name) != Some(marker.run_id.as_str())
        || marker.marker_identity != Identity::of(&metadata)
        || !run.is_directory
        || run.relative != Path::new(&marker.run_id)
        || manifest.is_directory
        || manifest.relative != run.relative.join("manifest.json")
        || !manifest.chain.starts_with(&run.chain)
        || marker.manifest_sha256.len() != 64
        || !marker
            .manifest_sha256
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
    {
        return Err(corrupt("cleanup marker identity invalid"));
    }
    Ok((marker, digest, metadata))
}

fn save_marker(run: &PreparedReplaceRun, cancel: &AtomicBool) -> Result<String, FileError> {
    let intent = run
        .record
        .cleanup_intent
        .as_ref()
        .ok_or_else(|| corrupt("cleanup intent missing"))?;
    if intent.directory_state != CleanupState::Removed
        || intent
            .files
            .iter()
            .any(|file| file.state != CleanupState::Removed)
    {
        return Err(corrupt("final marker precedes backup cleanup"));
    }
    cancelled(cancel)?;
    run.verify_location()?;
    let name = marker_name(&run.record.id);
    let mut file = run.store.open_with(&name, &temp_options())?;
    let manifest = paths::file_node(&run.store, &run.run_node.relative.join("manifest.json"))?;
    let (identity, expected) = run
        .manifest_stamp
        .as_ref()
        .ok_or_else(|| corrupt("manifest stamp missing"))?;
    if manifest.chain.last().map(|item| item.1) != Some(*identity) {
        return Err(corrupt("final manifest replaced"));
    }
    let marker = FinalMarker {
        schema_version: 1,
        run_id: run.record.id.clone(),
        root_native_path: run.record.root_native_path.clone(),
        root_identity: run.record.root_identity,
        storage_identity: run.store_identity,
        run_node: StoredNode::from_node(&run.run_node),
        manifest_node: StoredNode::from_node(&manifest),
        manifest_sha256: expected.clone(),
        marker_identity: Identity::of(&file.metadata()?),
    };
    let bytes =
        serde_json::to_vec(&marker).map_err(|_| corrupt("cleanup marker encoding failed"))?;
    file.write_all(&bytes)?;
    file.sync_all()?;
    read_marker(&run.store, OsStr::new(&name), cancel)?;
    run.verify_location()?;
    Ok(name)
}

pub(super) fn finish_run_cleanup(
    run: &PreparedReplaceRun,
    scope: &SearchScope,
    cancel: &AtomicBool,
) -> Result<(), FileError> {
    let name = save_marker(run, cancel)?;
    complete_marker(
        &run.store,
        &run.store_path,
        scope,
        OsStr::new(&name),
        cancel,
    )
}

fn complete_marker(
    store: &Dir,
    store_path: &Path,
    scope: &SearchScope,
    name: &OsStr,
    cancel: &AtomicBool,
) -> Result<(), FileError> {
    let (marker, checksum, metadata) = read_marker(store, name, cancel)?;
    verify_scope(scope)?;
    if marker.root_native_path != NativePath::from_path(&scope.root_path)
        || marker.root_identity != scope.root_identity
    {
        return Err(FileError::new("workspaceReplaceHistoryRoot", ""));
    }
    paths::root_is_current(store_path, marker.storage_identity)?;
    if Identity::of(&store.dir_metadata()?) != marker.storage_identity {
        return Err(corrupt("cleanup marker storage changed"));
    }
    let run_node = marker.run_node.to_node()?;
    match store.symlink_metadata(&marker.run_id) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.into()),
        Ok(_) => {
            if paths::resolve_node(store, &run_node.relative)? != run_node {
                return Err(corrupt("cleanup marker run directory changed"));
            }
            let directory = paths::open_directory(store, &run_node)?;
            for entry in directory.entries()? {
                if entry?.file_name() != "manifest.json" {
                    return Err(corrupt("unregistered entry after final marker"));
                }
            }
            match directory.symlink_metadata("manifest.json") {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error.into()),
                Ok(_) => {
                    let manifest = marker.manifest_node.to_node()?;
                    if paths::file_node(store, &manifest.relative)? != manifest {
                        return Err(corrupt("final cleanup manifest identity changed"));
                    }
                    let (digest, hashed) = stream_regular(
                        &directory,
                        OsStr::new("manifest.json"),
                        512 * 1024 * 1024,
                        Some(cancel),
                        |_| {},
                    )?;
                    if digest != marker.manifest_sha256 {
                        return Err(corrupt("final cleanup manifest bytes changed"));
                    }
                    let (source, opened) = rename_paths::source(&directory, &manifest)?;
                    if !paths::same_contents_metadata(&hashed, &opened) {
                        return Err(corrupt("final cleanup manifest changed before opening"));
                    }
                    verify_scope(scope)?;
                    paths::root_is_current(store_path, marker.storage_identity)?;
                    if paths::resolve_node(store, &run_node.relative)? != run_node {
                        return Err(corrupt("cleanup run changed before final removal"));
                    }
                    rename_paths::at_destination(
                        &directory,
                        OsStr::new("manifest.json"),
                        &source,
                        false,
                    )?;
                    if !paths::same_contents_metadata(&hashed, &source.metadata()?)
                        || !paths::same_contents_metadata(
                            &hashed,
                            &directory.symlink_metadata("manifest.json")?,
                        )
                    {
                        return Err(corrupt("final manifest changed before unlink"));
                    }
                    cancelled(cancel)?;
                    remove_temporary(&directory, &source, OsStr::new("manifest.json"))?;
                    drop(source);
                }
            }
            if directory.entries()?.next().transpose()?.is_some() {
                return Err(corrupt("final cleanup directory is not empty"));
            }
            drop(directory);
            let (source, _) = rename_paths::source(store, &run_node)?;
            verify_scope(scope)?;
            paths::root_is_current(store_path, marker.storage_identity)?;
            rename_paths::at_destination(store, OsStr::new(&marker.run_id), &source, true)?;
            remove_empty_directory(store, &source, OsStr::new(&marker.run_id))?;
            drop(source);
        }
    }
    // Keep the marker if a final I/O error occurs. Restart can still confirm
    // the exact directory, or its completed absence, without a manifest.
    let (current_hash, current_meta) =
        stream_regular(store, name, MARKER_LIMIT, Some(cancel), |_| {})?;
    if current_hash != checksum || !paths::same_contents_metadata(&metadata, &current_meta) {
        return Err(corrupt("cleanup marker changed"));
    }
    let marker_node = paths::file_node(store, Path::new(name))?;
    let (source, opened) = rename_paths::source(store, &marker_node)?;
    if !paths::same_contents_metadata(&metadata, &opened)
        || marker_node.chain.last().map(|item| item.1) != Some(marker.marker_identity)
    {
        return Err(corrupt("cleanup marker replaced"));
    }
    verify_scope(scope)?;
    paths::root_is_current(store_path, marker.storage_identity)?;
    rename_paths::at_destination(store, name, &source, false)?;
    if !paths::same_contents_metadata(&metadata, &source.metadata()?)
        || !paths::same_contents_metadata(&metadata, &store.symlink_metadata(name)?)
    {
        return Err(corrupt("cleanup marker changed before unlink"));
    }
    remove_temporary(store, &source, name)?;
    Ok(())
}

impl ReplaceBackupStore {
    pub(super) fn recover_cleanup_markers(
        &self,
        scope: &SearchScope,
        cancel: &AtomicBool,
    ) -> Result<RecoveredMarkers, FileError> {
        let Some((store, identity, _)) = self.history_entries(scope, cancel)? else {
            return Ok((0, vec![], HashSet::new()));
        };
        let mut names = vec![];
        for entry in store.entries()? {
            cancelled(cancel)?;
            let name = entry?.file_name();
            if marker_id(&name).is_some() {
                names.push(name);
            }
        }
        let mut completed = 0;
        let mut warnings = vec![];
        let mut blocked = HashSet::new();
        for name in names {
            cancelled(cancel)?;
            let id = marker_id(&name).unwrap().to_owned();
            blocked.insert(id.clone());
            if is_active(identity, &id)? {
                continue;
            }
            let _lease = match ActiveRunGuard::acquire(identity, &id) {
                Ok(lease) => lease,
                Err(error) if error.code == "workspaceReplaceBusy" => continue,
                Err(error) => return Err(error),
            };
            match complete_marker(&store, &self.path, scope, &name, cancel) {
                Ok(()) => {
                    completed += 1;
                    blocked.remove(&id);
                }
                Err(error) if error.code == "workspaceReplaceHistoryRoot" => {}
                Err(error) if error.code == "workspaceSearchCancelled" => return Err(error),
                Err(error) => warnings.push(safe_warning(&id, error.code)),
            }
        }
        Ok((completed, warnings, blocked))
    }
}

#[cfg(test)]
pub(super) fn save_marker_for_test(run: &PreparedReplaceRun) -> Result<String, FileError> {
    save_marker(run, &AtomicBool::new(false))
}
