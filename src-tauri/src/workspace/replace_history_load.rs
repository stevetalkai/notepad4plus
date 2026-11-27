// History grants access through its native manifest and retained directory
// identities, never through a display path or a caller-supplied file name.
use super::{
    paths::{self, Identity},
    replace_backup_manifest::read_record_stamped,
    replace_backup_store::{corrupt, open_store, valid_id, PreparedReplaceRun, ReplaceBackupStore},
    replace_history_active::ActiveRunGuard,
    replace_native_path::NativePath,
    search_read::{cancelled, verify_scope},
    search_scope::SearchScope,
};
use crate::files::FileError;
use std::{
    path::Path,
    sync::{atomic::AtomicBool, Arc},
};

impl ReplaceBackupStore {
    pub fn load_run(
        &self,
        scope: &SearchScope,
        run_id: &str,
        cancel: &AtomicBool,
    ) -> Result<PreparedReplaceRun, FileError> {
        cancelled(cancel)?;
        verify_scope(scope)?;
        if !valid_id(run_id) {
            return Err(corrupt("invalid run identifier"));
        }
        let (store, identity) = open_store(&self.path, false, Some(scope.root_identity))?;
        let active = ActiveRunGuard::acquire(identity, run_id)?;
        let store = Arc::new(store);
        let store_identity = identity;
        let id = run_id;
        cancelled(cancel)?;
        paths::root_is_current(&self.path, store_identity)?;
        if Identity::of(&store.dir_metadata()?) != store_identity {
            return Err(corrupt("backup store changed"));
        }
        let run_node = paths::resolve_node(&store, Path::new(id))?;
        let directory = paths::open_directory(&store, &run_node)?;
        let (record, stamp) = read_record_stamped(&directory, id, cancel)?;
        if record.root_native_path != NativePath::from_path(&scope.root_path)
            || record.root_identity != scope.root_identity
        {
            return Err(FileError::new(
                "workspaceReplaceHistoryRoot",
                "history belongs to a different root",
            ));
        }
        super::replace_history_cleanup_state::check_storage_anchors(
            &record,
            store_identity,
            &run_node,
        )?;
        let mut run = PreparedReplaceRun {
            directory: self.path.join(id),
            record,
            store_path: self.path.clone(),
            store,
            store_identity,
            run_node,
            manifest_stamp: Some(stamp),
            _active: active,
        };
        run.verify_location()?;
        verify_scope(scope)?;
        cancelled(cancel)?;
        run.verify_batch_report(cancel)?;
        run.reconcile(scope, cancel)?;
        Ok(run)
    }
}
