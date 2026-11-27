use super::{
    batch_record::{BatchHistoryPage, BatchHistoryRequest},
    commands::check_window,
    replace_backup_store::ReplaceBackupStore,
    WorkspaceSessions,
};
use crate::files::FileError;
use std::sync::atomic::AtomicBool;
use tauri::{AppHandle, Manager, WebviewWindow};

#[tauri::command]
pub async fn read_workspace_batch_history_results(
    window: WebviewWindow,
    app: AppHandle,
    request: BatchHistoryRequest,
) -> Result<BatchHistoryPage, FileError> {
    check_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<WorkspaceSessions>();
        let scope = state.replace_history_scope(&request.workspace_id)?;
        let store = ReplaceBackupStore::new(
            app.path()
                .app_data_dir()
                .map_err(|e| FileError::new("path", e.to_string()))?
                .join("BatchBackups"),
        );
        let run = store.load_run(&scope, &request.run_id, &AtomicBool::new(false))?;
        let reference =
            run.record.batch_report.as_ref().ok_or_else(|| {
                FileError::new("workspaceBatchHistory", "legacy report unavailable")
            })?;
        if run.record.cleanup_intent.is_some() {
            return Err(FileError::new(
                "workspaceBatchHistory",
                "history cleanup pending",
            ));
        }
        let count = reference.count;
        let files = run.batch_report_page(request.offset, true, &AtomicBool::new(false))?;
        Ok(BatchHistoryPage {
            workspace_id: request.workspace_id,
            run_id: request.run_id,
            offset: request.offset,
            total_files: count,
            has_more: request.offset.saturating_add(files.len()) < count,
            files,
        })
    })
    .await
    .map_err(|e| FileError::new("workspaceBatchHistory", e.to_string()))?
}
