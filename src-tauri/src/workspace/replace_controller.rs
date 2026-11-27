// Workspace replacement sessions: preview is read-only, execution consumes its
// retained native plan through the separate backup/write implementation.
// Unlike main's line-search preview, this uses the full-text replacement engine
// so multiline/zero-width expressions report what execution would really do.
use super::{
    paths,
    replace_matcher::ReplaceMatcher,
    replace_models::{
        ReplacePreviewFile, ReplacePreviewInfo, ReplacePreviewRequest, ReplacePreviewUpdate,
        ReplacePreviewValidation,
    },
    replace_plan::{ReplacePlan, ReplacePlannedFile},
    search_filter::SearchFilter,
    search_models::{SearchMode, SearchScopeInfo, SearchSkippedFile, MAX_SKIPPED_DETAILS},
    search_read::{cancelled, read_search_file, verify_scope, MAX_SEARCH_BYTES},
    search_scan::{ScanOptions, ScanStep, SearchScanner, Skipped},
    search_scope::SearchScope,
    search_whitespace::trim_search_text,
    sorting,
};
use crate::files::FileError;
use icu_collator::CollatorBorrowed;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex, TryLockError,
};

const FILES_PER_PAGE: usize = 100;

struct PreviewState {
    scanner: Option<SearchScanner>,
    matcher: ReplaceMatcher,
    update: ReplacePreviewUpdate,
    files: Vec<ReplacePlannedFile>,
    consumed: bool,
}

pub(super) struct ReplacePreviewController {
    pub scope: SearchScope,
    pub info: ReplacePreviewInfo,
    cancel: AtomicBool,
    state: Mutex<PreviewState>,
    validation: Mutex<()>,
    collator: CollatorBorrowed<'static>,
}

impl ReplacePreviewController {
    pub(super) fn new(
        scope: SearchScope,
        mut request: ReplacePreviewRequest,
    ) -> Result<Self, FileError> {
        request.search.query = trim_search_text(&request.search.query).to_owned();
        if request.search.query.is_empty() {
            return Err(FileError::new("workspaceSearchQuery", "query is empty"));
        }
        if request.search.mode != SearchMode::Standard {
            return Err(FileError::new(
                "workspaceReplaceMultiKeyword",
                "multi-keyword replacement is disabled",
            ));
        }
        let matcher = ReplaceMatcher::new(
            &request.search.query,
            &request.replacement,
            request.search.match_case,
            request.search.whole_word,
            request.search.is_regex,
        )?;
        let filter = SearchFilter::new(
            &request.search.selected_extensions,
            &request.search.glob_pattern,
            &request.search.file_name_keywords,
        )?;
        let collator = sorting::collator(request.search.locale.as_deref())?;
        let options = ScanOptions {
            include_hidden_files: request.search.include_hidden_files,
            excluded_directories: request
                .search
                .excluded_directory_names
                .iter()
                .map(|name| trim_search_text(name).to_owned())
                .filter(|name| !name.is_empty())
                .collect(),
        };
        let scanner = SearchScanner::new(scope.clone(), options, filter)?;
        let info = ReplacePreviewInfo {
            workspace_id: scope.workspace_id.clone(),
            preview_id: uuid::Uuid::new_v4().to_string(),
            scope: SearchScopeInfo {
                directory_id: scope.directory_id.clone(),
                name: scope.name.clone(),
                path: scope.path.clone(),
            },
            query: request.search.query,
            replacement: request.replacement,
            match_case: request.search.match_case,
            whole_word: request.search.whole_word,
            is_regex: request.search.is_regex,
        };
        let update = ReplacePreviewUpdate {
            workspace_id: info.workspace_id.clone(),
            preview_id: info.preview_id.clone(),
            scanned_files: 0,
            finished: false,
            cancelled: false,
            total_matches: 0,
            file_count: 0,
            files: vec![],
            skipped_file_count: 0,
            skipped_files: vec![],
            error: None,
        };
        Ok(Self {
            scope,
            info,
            cancel: AtomicBool::new(false),
            collator,
            validation: Mutex::new(()),
            state: Mutex::new(PreviewState {
                scanner: Some(scanner),
                matcher,
                update,
                files: vec![],
                consumed: false,
            }),
        })
    }

    pub(super) fn cancel(&self) {
        self.cancel.store(true, Ordering::Release);
        // A running page observes the same flag inside disk reads and ICU.
        if let Ok(mut state) = self.state.try_lock() {
            Self::stop(&mut state, true);
        }
    }

    fn stop(state: &mut PreviewState, was_cancelled: bool) {
        state.scanner = None;
        state.update.finished = true;
        state.update.cancelled |= was_cancelled;
        if was_cancelled {
            state.files.clear();
        }
    }

    pub(super) fn validate_before_file(
        &self,
        before_file: impl FnMut(usize),
    ) -> Result<ReplacePreviewValidation, FileError> {
        let _validation = match self.validation.try_lock() {
            Ok(guard) => guard,
            Err(TryLockError::WouldBlock) => {
                return Err(FileError::new(
                    "workspaceSearchBusy",
                    "preview validation is running",
                ))
            }
            Err(TryLockError::Poisoned(_)) => {
                return Err(FileError::new("state", "preview validation unavailable"))
            }
        };
        let plan = {
            let state = self
                .state
                .lock()
                .map_err(|_| FileError::new("state", "preview state unavailable"))?;
            if !state.update.finished
                || state.consumed
                || state.update.cancelled
                || state.update.error.is_some()
                || self.cancel.load(Ordering::Acquire)
            {
                return Err(FileError::new(
                    "workspaceReplaceUnavailable",
                    "complete current preview required",
                ));
            }
            ReplacePlan {
                scope: self.scope.clone(),
                info: self.info.clone(),
                files: state.files.clone(),
            }
        };
        // Disk reads hold neither the workspace lock nor the page lock. Cancel
        // and a replacement workspace can interrupt validation immediately.
        let result = plan.validate(&self.cancel, before_file);
        if let Err(error) = &result {
            let mut state = self
                .state
                .lock()
                .map_err(|_| FileError::new("state", "preview state unavailable"))?;
            Self::stop(&mut state, error.code == "workspaceSearchCancelled");
            state.files.clear();
            if error.code != "workspaceSearchCancelled" {
                state.update.error = Some(error.clone());
            }
        }
        result
    }

    pub(super) fn execute(
        &self,
        backup: &super::replace_backup_store::ReplaceBackupStore,
        files: &crate::files::FileSessions,
        hook: impl FnMut(super::replace_execute::ExecutionStage),
        on_write: impl FnMut(
            &ReplacePlannedFile,
            Option<&paths::Node>,
        ) -> Result<Vec<String>, FileError>,
    ) -> Result<super::replace_execution_models::ReplaceExecutionResult, FileError> {
        let _execution = self.validation.try_lock().map_err(|_| {
            FileError::new("workspaceSearchBusy", "preview confirmation is running")
        })?;
        let plan = {
            let mut state = self
                .state
                .lock()
                .map_err(|_| FileError::new("state", "preview state unavailable"))?;
            if !state.update.finished
                || state.update.cancelled
                || state.update.error.is_some()
                || state.consumed
                || self.cancel.load(Ordering::Acquire)
            {
                return Err(FileError::new(
                    "workspaceReplaceUnavailable",
                    "complete current preview required",
                ));
            }
            state.consumed = true;
            ReplacePlan {
                scope: self.scope.clone(),
                info: self.info.clone(),
                files: state.files.clone(),
            }
        };
        let result = super::replace_execute::execute_plan(
            &plan,
            backup,
            files,
            &self.cancel,
            hook,
            on_write,
        );
        // Execution owns its captured plan until the final persisted result;
        // cancellation may clear the UI's retained preview without dropping it.
        if let Ok(mut state) = self.state.lock() {
            state.files.clear();
            state.update.cancelled |= result.cancelled;
            if let Some(error) = &result.error {
                state.update.error = Some(error.clone());
            }
        }
        Ok(result)
    }

    pub(super) fn page(&self) -> Result<ReplacePreviewUpdate, FileError> {
        let mut state = match self.state.try_lock() {
            Ok(state) => state,
            Err(TryLockError::WouldBlock) => {
                return Err(FileError::new(
                    "workspaceSearchBusy",
                    "preview page is running",
                ))
            }
            Err(TryLockError::Poisoned(_)) => {
                return Err(FileError::new("state", "preview state unavailable"))
            }
        };
        if self.cancel.load(Ordering::Acquire) {
            Self::stop(&mut state, true);
        }
        if !state.update.finished {
            if let Err(error) = self.scan_page(&mut state) {
                let was_cancelled = error.code == "workspaceSearchCancelled";
                self.cancel.store(true, Ordering::Release);
                Self::stop(&mut state, was_cancelled);
                if !was_cancelled {
                    state.update.error = Some(error);
                }
                state.files.clear();
            }
        }
        state.update.files.sort_by(|left, right| {
            sorting::compare_names(&self.collator, &left.relative_path, &right.relative_path)
                .then_with(|| left.id.cmp(&right.id))
        });
        Ok(state.update.clone())
    }

    fn scan_page(&self, state: &mut PreviewState) -> Result<(), FileError> {
        verify_scope(&self.scope)?;
        for _ in 0..FILES_PER_PAGE {
            cancelled(&self.cancel)?;
            match state
                .scanner
                .as_mut()
                .ok_or_else(paths::changed)?
                .next(&self.cancel)
            {
                ScanStep::File(node) => {
                    state.update.scanned_files += 1;
                    let text = match read_search_file(&self.scope, &node, &self.cancel) {
                        Ok(text) => text,
                        Err(error) if error.code == "workspaceSearchCancelled" => {
                            return Err(error)
                        }
                        Err(error) => {
                            let size_bytes = paths::file_stamp(&self.scope.root, &node)
                                .map(|s| s.len())
                                .unwrap_or(0);
                            Self::skip(
                                &self.scope,
                                state,
                                Skipped {
                                    path: node.relative,
                                    size_bytes,
                                    limit_bytes: MAX_SEARCH_BYTES,
                                    error,
                                },
                            );
                            continue;
                        }
                    };
                    let replaced = state.matcher.transform(&text.text, &self.cancel)?;
                    // Drop the generated body before scanning the next file. Preview retains only summaries.
                    drop(replaced.text);
                    if replaced.match_count > 0 {
                        state.update.total_matches = state
                            .update
                            .total_matches
                            .checked_add(replaced.match_count)
                            .ok_or_else(|| {
                                FileError::new(
                                    "workspaceReplaceUnavailable",
                                    "match count overflow",
                                )
                            })?;
                        let summary = ReplacePreviewFile {
                            id: uuid::Uuid::new_v4().to_string(),
                            file_name: node
                                .relative
                                .file_name()
                                .unwrap_or_default()
                                .to_string_lossy()
                                .into_owned(),
                            path: self
                                .scope
                                .root_path
                                .join(&node.relative)
                                .to_string_lossy()
                                .into_owned(),
                            relative_path: node
                                .relative
                                .strip_prefix(&self.scope.relative_root)
                                .map_err(|_| paths::changed())?
                                .to_string_lossy()
                                .into_owned(),
                            match_count: replaced.match_count,
                            changed: replaced.changed,
                        };
                        state.files.push(ReplacePlannedFile {
                            summary: summary.clone(),
                            node,
                            raw_sha256: text.raw_sha256,
                        });
                        state.update.files.push(summary);
                        state.update.file_count = state.update.files.len();
                    }
                }
                ScanStep::Skipped(skipped) => Self::skip(&self.scope, state, skipped),
                ScanStep::Finished => {
                    Self::stop(state, false);
                    break;
                }
                ScanStep::Cancelled => {
                    Self::stop(state, true);
                    break;
                }
            }
        }
        verify_scope(&self.scope)?;
        cancelled(&self.cancel)
    }

    fn skip(scope: &SearchScope, state: &mut PreviewState, skipped: Skipped) {
        state.update.skipped_file_count += 1;
        if state.update.skipped_files.len() < MAX_SKIPPED_DETAILS {
            state.update.skipped_files.push(SearchSkippedFile {
                id: uuid::Uuid::new_v4().to_string(),
                file_name: skipped
                    .path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned(),
                path: scope
                    .root_path
                    .join(skipped.path)
                    .to_string_lossy()
                    .into_owned(),
                size_bytes: skipped.size_bytes,
                limit_bytes: skipped.limit_bytes,
                error: Some(skipped.error),
            });
        }
    }
}
