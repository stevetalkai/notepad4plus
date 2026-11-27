pub mod batch_history_commands;
mod batch_history_report;
pub mod batch_read;
pub mod batch_record;
pub mod commands;
pub mod comparison_preview;
pub mod creation_commands;
pub mod creation_paths;
mod creation_service;
#[cfg(test)]
mod creation_test_hooks;
#[cfg(test)]
mod creation_tests;
pub mod node_utilities_commands;
#[cfg(target_os = "linux")]
mod node_utilities_linux;
mod node_utilities_models;
mod node_utilities_platform;
mod node_utilities_service;
#[cfg(test)]
mod node_utilities_tests;
#[cfg(windows)]
mod node_utilities_windows;
pub mod paths;
pub mod record_commands;
mod record_service;
mod records;
pub mod rename_commands;
mod rename_names;
mod rename_nodes;
mod rename_paths;
pub mod rename_platform;
#[cfg(test)]
mod rename_safety_tests;
mod rename_service;
#[cfg(test)]
mod rename_test_hooks;
#[cfg(test)]
mod rename_tests;
pub mod replace_backup_manifest;
pub mod replace_backup_models;
pub mod replace_backup_store;
#[cfg(test)]
mod replace_backup_tests;
mod replace_backup_validation;
pub mod replace_commands;
mod replace_controller;
mod replace_execute;
pub mod replace_execution_commands;
mod replace_execution_models;
mod replace_execution_service;
#[cfg(test)]
mod replace_execution_tests;
pub mod replace_history_active;
mod replace_history_cleanup_marker;
pub mod replace_history_cleanup_state;
pub mod replace_history_commands;
mod replace_history_list;
mod replace_history_load;
mod replace_history_models;
mod replace_history_preview;
mod replace_history_prune;
mod replace_history_reconcile;
mod replace_history_restore_state;
mod replace_history_service;
#[cfg(test)]
mod replace_history_tests;
mod replace_matcher;
#[cfg(test)]
mod replace_matcher_tests;
mod replace_models;
mod replace_mutation;
pub mod replace_native_path;
mod replace_plan;
#[cfg(any(test, feature = "test-support"))]
pub mod replace_restore_test_support;
mod replace_service;
#[cfg(test)]
mod replace_service_tests;
#[cfg(test)]
mod replace_validation_tests;
pub mod replace_write;
pub mod replace_write_platform;
pub mod search_commands;
mod search_controller;
pub mod search_filter;
mod search_literal;
mod search_matcher;
#[cfg(test)]
mod search_matcher_tests;
mod search_models;
pub mod search_read;
mod search_regex;
#[cfg(test)]
mod search_review_tests;
mod search_scan;
#[cfg(test)]
mod search_scan_tests;
pub mod search_scope;
mod search_service;
#[cfg(test)]
mod search_service_tests;
mod search_whitespace;
#[cfg(test)]
mod search_whitespace_tests;
mod search_worker;
pub mod session;
mod sorting;
pub mod trash_commands;
mod trash_models;
mod trash_platform;
#[cfg(all(test, unix))]
mod trash_safety_tests;
mod trash_service;
#[cfg(test)]
mod trash_tests;
#[cfg(windows)]
mod trash_windows;
mod tree;

pub use session::{Session, Workspace, WorkspaceExtension, WorkspaceInfo, WorkspaceSessions};

/// A folder passed by the system as the only item of an open request becomes
/// the workspace, like a picked folder (R15).
pub(crate) fn open_directory(
    state: &WorkspaceSessions,
    window: &tauri::WebviewWindow,
    path: &std::path::Path,
) -> Result<WorkspaceInfo, crate::files::FileError> {
    let revision = state.begin_pick()?;
    let info = state.select(revision, path)?;
    state.start_index(&info.id, index_commands::emitter(window))?;
    Ok(info)
}
// Shared with the Markdown preview: an already authorized local image path.
pub(crate) use node_utilities_models::ShowNodeMode;
pub(crate) use node_utilities_platform::show as show_in_file_manager;

/// Shared with Markdown image cleanup: recovery-capable trash only, never a
/// permanent delete, for an ordinary file whose metadata was just verified.
pub fn trash_file(
    path: &std::path::Path,
    metadata: &cap_std::fs::Metadata,
) -> Result<(), crate::files::FileError> {
    trash_platform::trash(path, false, paths::Identity::of(metadata)).map(|_| ())
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod safety_tests;

#[cfg(test)]
mod record_tests;

#[cfg(test)]
mod restore_tests;

#[cfg(test)]
mod annotation_tests;

pub mod annotation_commands;
mod annotation_models;
#[cfg(test)]
mod annotation_safety_tests;

#[cfg(test)]
mod annotation_pending_tests;
#[cfg(test)]
mod annotation_retry_tests;
mod annotation_service;
mod annotation_store;
mod index_catalog;
mod index_changes;
pub mod index_commands;
pub mod index_controller;
mod index_matching;
pub mod index_models;
pub mod index_scan;
mod index_service;
#[cfg(test)]
mod index_service_tests;
#[cfg(test)]
mod index_tests;
mod index_worker;
#[cfg(test)]
mod index_worker_tests;
