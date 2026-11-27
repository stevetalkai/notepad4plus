use super::{
    paths::{self, Node},
    search_filter::SearchFilter,
    search_models::*,
    search_read::{verify_scope, MAX_SEARCH_BYTES},
    search_scan::{ScanOptions, ScanStep, SearchScanner, Skipped},
    search_scope::SearchScope,
    search_whitespace::trim_search_text,
    search_worker::{CompletedFile, SearchJob, SearchWorker},
    sorting,
};
use crate::files::FileError;
use std::{
    collections::{HashMap, VecDeque},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, TryLockError,
    },
    time::{Duration, Instant},
};

pub(super) type SearchEmitter = Arc<dyn Fn(SearchUpdate) + Send + Sync>;

struct PendingRows {
    node: Node,
    matches: VecDeque<SearchLineMatch>,
}
struct SearchData {
    groups: HashMap<PathBuf, SearchFileGroup>,
    nodes: HashMap<String, Arc<Node>>,
    skipped: Vec<SearchSkippedFile>,
    skipped_count: usize,
    scanned: usize,
    count: usize,
    total: usize,
    pending: VecDeque<PendingRows>,
    continuations: VecDeque<SearchJob>,
    exhausted: bool,
    error: Option<FileError>,
}
impl SearchData {
    fn new() -> Self {
        Self {
            groups: HashMap::new(),
            nodes: HashMap::new(),
            skipped: vec![],
            skipped_count: 0,
            scanned: 0,
            count: 0,
            total: 0,
            pending: VecDeque::new(),
            continuations: VecDeque::new(),
            exhausted: false,
            error: None,
        }
    }
    fn finished(&self) -> bool {
        self.exhausted && self.pending.is_empty() && self.continuations.is_empty()
    }
    fn skip(&mut self, scope: &SearchScope, skipped: Skipped) {
        self.skipped_count += 1;
        if self.skipped.len() >= MAX_SKIPPED_DETAILS {
            return;
        }
        self.skipped.push(SearchSkippedFile {
            id: uuid::Uuid::new_v4().to_string(),
            file_name: skipped
                .path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            path: scope
                .root_path
                .join(&skipped.path)
                .to_string_lossy()
                .into_owned(),
            size_bytes: skipped.size_bytes,
            limit_bytes: skipped.limit_bytes,
            error: Some(skipped.error),
        });
    }
    fn accept(&mut self, scope: &SearchScope, complete: CompletedFile) {
        if self.error.is_some() {
            return;
        }
        if complete.job.after_line == 0 {
            self.scanned += 1;
        }
        match complete.result {
            Ok(page) => {
                if let Some(after_line) = page.resume_after_line {
                    self.continuations.push_back(SearchJob {
                        node: complete.job.node.clone(),
                        after_line,
                    });
                }
                if !page.matches.is_empty() {
                    self.pending.push_back(PendingRows {
                        node: complete.job.node,
                        matches: page.matches.into(),
                    });
                }
            }
            Err(error) if error.code == "workspaceSearchCancelled" => {}
            Err(error) if error.code == "workspaceSearchRegex" => {
                self.error = Some(error);
                self.exhausted = true;
                self.continuations.clear();
            }
            Err(error) => {
                let size_bytes = paths::file_stamp(&scope.root, &complete.job.node)
                    .map(|m| m.len())
                    .unwrap_or(0);
                let limit_bytes = if error.code == "tooLarge" {
                    MAX_SEARCH_BYTES
                } else {
                    0
                };
                self.skip(
                    scope,
                    Skipped {
                        path: complete.job.node.relative,
                        size_bytes,
                        limit_bytes,
                        error,
                    },
                );
            }
        }
    }
    fn drain(
        &mut self,
        scope: &SearchScope,
        target: usize,
        registry: &Mutex<HashMap<String, Arc<Node>>>,
    ) -> Result<(), FileError> {
        let mut registry = registry
            .lock()
            .map_err(|_| FileError::new("state", "search results unavailable"))?;
        while self.count < target {
            let Some(front) = self.pending.front_mut() else {
                break;
            };
            let key = front.node.relative.clone();
            let group = self
                .groups
                .entry(key.clone())
                .or_insert_with(|| SearchFileGroup {
                    id: uuid::Uuid::new_v4().to_string(),
                    file_name: front
                        .node
                        .relative
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned(),
                    path: scope
                        .root_path
                        .join(&front.node.relative)
                        .to_string_lossy()
                        .into_owned(),
                    relative_path: front
                        .node
                        .relative
                        .strip_prefix(&scope.relative_root)
                        .unwrap_or(&front.node.relative)
                        .to_string_lossy()
                        .into_owned(),
                    matches: vec![],
                });
            let node = self
                .nodes
                .entry(group.id.clone())
                .or_insert_with(|| Arc::new(front.node.clone()));
            if let Some(mut row) = front.matches.pop_front() {
                row.id = uuid::Uuid::new_v4().to_string();
                registry.insert(row.id.clone(), node.clone());
                self.total += row.match_count;
                self.count += 1;
                group.matches.push(row);
            }
            if front.matches.is_empty() {
                self.pending.pop_front();
            }
        }
        Ok(())
    }
}

struct SearchState {
    scanner: SearchScanner,
    worker: SearchWorker,
    data: SearchData,
}
pub(super) struct SearchController {
    pub info: SearchInfo,
    pub scope: SearchScope,
    request: SearchRequest,
    cancel: AtomicBool,
    started: Instant,
    state: Mutex<SearchState>,
    result_nodes: Mutex<HashMap<String, Arc<Node>>>,
}
impl SearchController {
    pub fn new(scope: SearchScope, mut request: SearchRequest) -> Result<Self, FileError> {
        request.query = trim_search_text(&request.query).to_owned();
        if request.is_regex {
            request.mode = SearchMode::Standard;
        }
        if request.query.is_empty() {
            return Err(FileError::new("workspaceSearchQuery", "empty query"));
        }
        // Validate locale and every matcher before a search session becomes visible.
        sorting::collator(request.locale.as_deref())?;
        let worker = SearchWorker::new(&request)?;
        let filter = SearchFilter::new(
            &request.selected_extensions,
            &request.glob_pattern,
            &request.file_name_keywords,
        )?;
        let options = ScanOptions {
            include_hidden_files: request.include_hidden_files,
            excluded_directories: request
                .excluded_directory_names
                .iter()
                .map(|name| name.trim().to_owned())
                .filter(|name| !name.is_empty())
                .collect(),
        };
        let scanner = SearchScanner::new(scope.clone(), options, filter)?;
        let info = SearchInfo {
            search_id: uuid::Uuid::new_v4().to_string(),
            workspace_id: scope.workspace_id.clone(),
            scope: SearchScopeInfo {
                directory_id: scope.directory_id.clone(),
                name: scope.name.clone(),
                path: scope.path.clone(),
            },
        };
        Ok(Self {
            info,
            scope,
            request,
            cancel: AtomicBool::new(false),
            started: Instant::now(),
            state: Mutex::new(SearchState {
                scanner,
                worker,
                data: SearchData::new(),
            }),
            result_nodes: Mutex::new(HashMap::new()),
        })
    }
    pub fn cancel(&self) {
        self.cancel.store(true, Ordering::Release);
        if let Ok(mut state) = self.state.try_lock() {
            self.release_scan(&mut state);
        }
    }
    fn release_scan(&self, state: &mut SearchState) {
        state.scanner.next(&self.cancel);
        if !state.data.finished() {
            state.data.exhausted = false;
        }
        state.data.continuations.clear();
        state.data.pending.clear();
    }
    pub fn is_cancelled(&self) -> bool {
        self.cancel.load(Ordering::Acquire)
    }
    fn snapshot(&self, data: &SearchData) -> SearchUpdate {
        let collator = sorting::collator(self.request.locale.as_deref()).expect("validated locale");
        let mut file_groups: Vec<_> = data.groups.values().cloned().collect();
        file_groups.sort_by(|a, b| sorting::compare_names(&collator, &a.path, &b.path));
        SearchUpdate {
            search_id: self.info.search_id.clone(),
            workspace_id: self.info.workspace_id.clone(),
            scanned_files: data.scanned,
            finished: data.finished(),
            result: SearchResult {
                query: self.request.query.clone(),
                mode: self.request.mode,
                match_case: self.request.match_case,
                total_matches: data.total,
                file_count: file_groups.len(),
                skipped_file_count: data.skipped_count,
                skipped_files: data.skipped.clone(),
                is_truncated: !data.finished(),
                elapsed_seconds: self.started.elapsed().as_secs_f64(),
                error: data.error.clone(),
            },
            file_groups,
        }
    }
    pub fn page(&self, emit: SearchEmitter) -> Result<SearchUpdate, FileError> {
        let mut state = match self.state.try_lock() {
            Ok(state) => state,
            Err(TryLockError::WouldBlock) => {
                return Err(FileError::new(
                    "workspaceSearchBusy",
                    "page is already running",
                ))
            }
            Err(_) => return Err(FileError::new("state", "folder search state unavailable")),
        };
        let result = self.page_locked(&mut state, emit);
        if result.is_err()
            || result
                .as_ref()
                .is_ok_and(|update| update.result.error.is_some())
        {
            self.cancel.store(true, Ordering::Release);
        }
        // Every error and cancellation path releases the scan while its lock
        // is still held; this includes closing from the final progress emit.
        if self.is_cancelled() {
            self.release_scan(&mut state);
        }
        result
    }

    fn page_locked(
        &self,
        state: &mut SearchState,
        emit: SearchEmitter,
    ) -> Result<SearchUpdate, FileError> {
        verify_scope(&self.scope)?;
        if self.is_cancelled() {
            return Ok(self.snapshot(&state.data));
        }
        let target = state.data.count.saturating_add(PAGE_SIZE);
        state.data.drain(&self.scope, target, &self.result_nodes)?;
        let mut last_progress = Instant::now();
        while state.data.count < target && !state.data.finished() && !self.is_cancelled() {
            let mut jobs = Vec::new();
            while jobs.len() < 4 && !self.is_cancelled() {
                if let Some(job) = state.data.continuations.pop_front() {
                    jobs.push(job);
                    continue;
                }
                if state.data.exhausted {
                    break;
                }
                match state.scanner.next(&self.cancel) {
                    ScanStep::File(node) => jobs.push(SearchJob {
                        node,
                        after_line: 0,
                    }),
                    ScanStep::Skipped(skipped) => state.data.skip(&self.scope, skipped),
                    ScanStep::Finished => state.data.exhausted = true,
                    ScanStep::Cancelled => self.cancel(),
                }
            }
            if jobs.is_empty() {
                break;
            }
            let SearchState { worker, data, .. } = &mut *state;
            let mut drain_error = None;
            worker.run_batch(&self.scope, jobs, &self.cancel, |complete| {
                if self.is_cancelled() {
                    return;
                }
                data.accept(&self.scope, complete);
                if let Err(error) = data.drain(&self.scope, target, &self.result_nodes) {
                    drain_error = Some(error);
                    self.cancel();
                    return;
                }
                if data.error.is_some() {
                    self.cancel();
                    return;
                }
                if last_progress.elapsed() >= Duration::from_millis(150) {
                    emit(self.snapshot(data));
                    last_progress = Instant::now();
                }
            })?;
            if let Some(error) = drain_error {
                return Err(error);
            }
            state.data.drain(&self.scope, target, &self.result_nodes)?;
        }
        verify_scope(&self.scope)?;
        let result = self.snapshot(&state.data);
        if !self.is_cancelled() {
            emit(result.clone());
        }
        Ok(result)
    }
    pub fn result_node(&self, match_id: &str) -> Result<Node, FileError> {
        let registry = self
            .result_nodes
            .lock()
            .map_err(|_| FileError::new("state", "folder search results unavailable"))?;
        registry
            .get(match_id)
            .map(|node| (**node).clone())
            .ok_or_else(|| {
                FileError::new(
                    "workspaceSearchUnavailable",
                    "registered search match required",
                )
            })
    }
}
impl Drop for SearchController {
    fn drop(&mut self) {
        self.cancel();
    }
}
