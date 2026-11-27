// Private confirmation data: display paths are never accepted as filesystem authority.
// Each digest comes from the same bounded read used for the full-text preview.
use super::{
    paths::Node,
    replace_models::{ReplacePreviewFile, ReplacePreviewInfo, ReplacePreviewValidation},
    search_read::{cancelled, read_search_file, verify_scope},
    search_scope::SearchScope,
};
use crate::files::FileError;
use std::sync::atomic::AtomicBool;

#[derive(Clone)]
pub(super) struct ReplacePlannedFile {
    pub summary: ReplacePreviewFile,
    pub node: Node,
    pub raw_sha256: String,
}

#[derive(Clone)]
pub(super) struct ReplacePlan {
    pub scope: SearchScope,
    pub info: ReplacePreviewInfo,
    pub files: Vec<ReplacePlannedFile>,
}

impl ReplacePlan {
    pub(super) fn validate(
        &self,
        cancel: &AtomicBool,
        mut before_file: impl FnMut(usize),
    ) -> Result<ReplacePreviewValidation, FileError> {
        cancelled(cancel)?;
        verify_scope(&self.scope)?;
        let mut matches = 0usize;
        for (index, file) in self.files.iter().enumerate() {
            before_file(index);
            cancelled(cancel)?;
            // Node includes native names and every parent identity. A same-byte
            // replacement is not accepted as the file selected by the preview.
            let current = read_search_file(&self.scope, &file.node, cancel).map_err(|error| {
                if error.code == "workspaceSearchCancelled" {
                    error
                } else {
                    changed(file)
                }
            })?;
            if current.raw_sha256 != file.raw_sha256 {
                return Err(changed(file));
            }
            matches = matches
                .checked_add(file.summary.match_count)
                .ok_or_else(|| {
                    FileError::new("workspaceReplaceUnavailable", "match count overflow")
                })?;
        }
        verify_scope(&self.scope)?;
        cancelled(cancel)?;
        Ok(ReplacePreviewValidation {
            workspace_id: self.info.workspace_id.clone(),
            preview_id: self.info.preview_id.clone(),
            total_matches: matches,
            file_count: self.files.len(),
            verified_files: self.files.len(),
        })
    }
}

fn changed(file: &ReplacePlannedFile) -> FileError {
    FileError::new(
        "workspaceReplaceChanged",
        file.summary.relative_path.clone(),
    )
}
