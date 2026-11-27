use super::{
    index_changes::{structural, ChangeBatch},
    index_controller::{IndexController, IndexEmitter, IndexState, Signal},
    index_scan::{self, IndexRoot},
    paths, tree,
};
use crate::files::FileError;
use notify::{Config, RecommendedWatcher, RecursiveMode, Watcher};
use std::{
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc::{Receiver, RecvTimeoutError, SyncSender, TrySendError},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

const DEBOUNCE: Duration = Duration::from_millis(1500);
const ROOT_INTERVAL: Duration = Duration::from_secs(2);

pub(super) struct Maintenance {
    last_root: Instant,
    last_reconcile: Instant,
    reconcile_interval: Option<Duration>,
}

impl Maintenance {
    pub fn new(now: Instant, reconcile_interval: Option<Duration>) -> Self {
        Self {
            last_root: now,
            last_reconcile: now,
            reconcile_interval,
        }
    }
    pub fn due(&mut self, now: Instant) -> (bool, bool) {
        let root = now.duration_since(self.last_root) >= ROOT_INTERVAL;
        if root {
            self.last_root = now;
        }
        let reconcile = self
            .reconcile_interval
            .is_some_and(|interval| now.duration_since(self.last_reconcile) >= interval);
        if reconcile {
            self.last_reconcile = now;
        }
        (root, reconcile)
    }
}

pub(super) fn reconcile_interval() -> Option<Duration> {
    #[cfg(windows)]
    {
        Some(Duration::from_secs(60))
    }
    #[cfg(not(windows))]
    {
        None
    }
}

pub(super) struct Worker {
    root: IndexRoot,
    state: Arc<Mutex<IndexState>>,
    stop: Arc<AtomicBool>,
    generation: Arc<AtomicU64>,
    overflow: Arc<AtomicBool>,
    sender: SyncSender<Signal>,
    emitter: IndexEmitter,
}

impl Worker {
    pub fn new(controller: &IndexController, emitter: IndexEmitter) -> Self {
        Self {
            root: controller.root.clone(),
            state: controller.state.clone(),
            stop: controller.stop.clone(),
            generation: controller.generation.clone(),
            overflow: controller.overflow.clone(),
            sender: controller.sender.clone(),
            emitter,
        }
    }
    fn cancelled(&self, generation: u64) -> bool {
        self.stop.load(Ordering::Acquire) || self.generation.load(Ordering::Acquire) != generation
    }
    fn publish(&self, tree_changed: bool) {
        if self.stop.load(Ordering::Acquire) {
            return;
        }
        let snapshot = self
            .state
            .lock()
            .ok()
            .map(|state| state.snapshot(&self.root, tree_changed));
        if let Some(snapshot) = snapshot {
            if !self.stop.load(Ordering::Acquire) {
                (self.emitter)(snapshot);
            }
        }
    }
    pub(super) fn watch(&self) -> Option<RecommendedWatcher> {
        let generation = self.generation.load(Ordering::Acquire);
        let result = (|| -> Result<RecommendedWatcher, String> {
            paths::root_is_current(&self.root.path, self.root.identity)
                .map_err(|error| error.detail)?;
            let sender = self.sender.clone();
            let overflow = self.overflow.clone();
            let stop = self.stop.clone();
            let current_generation = self.generation.clone();
            let mut watcher = RecommendedWatcher::new(
                move |event: notify::Result<notify::Event>| {
                    if stop.load(Ordering::Acquire)
                        || current_generation.load(Ordering::Acquire) != generation
                    {
                        return;
                    }
                    let signal = match event {
                        Ok(event) if structural(&event) => Signal::Event(event),
                        Ok(_) => return,
                        Err(error) => Signal::WatchError {
                            generation,
                            detail: error.to_string(),
                        },
                    };
                    if matches!(sender.try_send(signal), Err(TrySendError::Full(_))) {
                        overflow.store(true, Ordering::Release);
                    }
                },
                Config::default().with_follow_symlinks(false),
            )
            .map_err(|error| error.to_string())?;
            watcher
                .watch(&self.root.path, RecursiveMode::Recursive)
                .map_err(|error| error.to_string())?;
            paths::root_is_current(&self.root.path, self.root.identity)
                .map_err(|error| error.detail)?;
            Ok(watcher)
        })();
        if let Ok(mut state) = self.state.lock() {
            if self.cancelled(generation) {
                return None;
            }
            state.watch_warning = result
                .as_ref()
                .err()
                .map(|detail| FileError::new("workspaceWatch", detail));
        }
        result.ok()
    }
    pub(super) fn full_scan(&self, tree_changed: bool) {
        let generation = self.generation.load(Ordering::Acquire);
        let limit = match self.state.lock() {
            Ok(mut state) => {
                if self.cancelled(generation) {
                    return;
                }
                state.is_scanning = true;
                state.catalog.limit
            }
            Err(_) => return,
        };
        self.publish(false);
        let scan = index_scan::scan(&self.root, &index_scan::root_node(), limit + 1, || {
            self.cancelled(generation)
        });
        if self.cancelled(generation) {
            return;
        }
        let mut changed = false;
        if let Ok(mut state) = self.state.lock() {
            if self.cancelled(generation) {
                return;
            }
            state.is_scanning = false;
            match scan {
                Ok(scan) => {
                    changed = state.catalog.rebuild(scan.files);
                    state.read_warning = scan.warning;
                }
                Err(error) => {
                    state.read_warning = Some(FileError::new("workspaceIndexRead", error.detail))
                }
            }
        }
        self.publish(tree_changed || changed);
    }
    pub(super) fn apply(&self, batch: ChangeBatch) {
        if batch.is_empty() {
            return;
        }
        if batch.full_scan {
            self.full_scan(true);
            return;
        }
        let generation = self.generation.load(Ordering::Acquire);
        let limit = match self.state.lock() {
            Ok(state) => state.catalog.limit,
            Err(_) => return,
        };
        if let Err(error) = paths::root_is_current(&self.root.path, self.root.identity) {
            if let Ok(mut state) = self.state.lock() {
                if self.cancelled(generation) {
                    return;
                }
                state.read_warning = Some(FileError::new("workspaceIndexRead", error.detail));
            }
            self.publish(false);
            return;
        }
        let mut replacements = Vec::new();
        let mut warning = None;
        for relative in batch.collapsed() {
            if self.cancelled(generation) {
                return;
            }
            let metadata = self.root.directory.symlink_metadata(&relative);
            let files = match metadata {
                Err(error)
                    if matches!(
                        error.kind(),
                        std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory
                    ) =>
                {
                    vec![]
                }
                Err(error) => {
                    warning = Some(FileError::new("workspaceIndexRead", error.to_string()));
                    continue;
                }
                Ok(metadata)
                    if paths::reject_link(&metadata).is_err()
                        || (!metadata.is_dir() && !metadata.is_file())
                        || tree::excluded(
                            &relative.file_name().unwrap_or_default().to_string_lossy(),
                            metadata.is_dir(),
                        ) =>
                {
                    vec![]
                }
                Ok(_) => {
                    let node = match paths::resolve_node(&self.root.directory, &relative) {
                        Ok(node) => node,
                        Err(error)
                            if error.code == "workspaceFileMissing"
                                || error.code == "workspaceLink"
                                || error.code == "notFile" =>
                        {
                            replacements.push((relative, vec![]));
                            continue;
                        }
                        Err(error) => {
                            warning = Some(FileError::new("workspaceIndexRead", error.detail));
                            continue;
                        }
                    };
                    match index_scan::scan(&self.root, &node, limit + 1, || {
                        self.cancelled(generation)
                    }) {
                        Ok(scan) => {
                            if scan.files.len() > limit {
                                self.full_scan(true);
                                return;
                            }
                            if scan.warning.is_some() {
                                warning = scan.warning;
                            }
                            scan.files
                        }
                        Err(error) => {
                            warning = Some(FileError::new("workspaceIndexRead", error.detail));
                            continue;
                        }
                    }
                }
            };
            replacements.push((relative, files));
        }
        if self.cancelled(generation) {
            return;
        }
        if let Err(error) = paths::root_is_current(&self.root.path, self.root.identity) {
            if let Ok(mut state) = self.state.lock() {
                if self.cancelled(generation) {
                    return;
                }
                state.read_warning = Some(FileError::new("workspaceIndexRead", error.detail));
            }
            self.publish(false);
            return;
        }
        if let Ok(mut state) = self.state.lock() {
            if self.cancelled(generation) {
                return;
            }
            state.catalog.apply(replacements);
            state.read_warning = warning;
        }
        // Structural changes also refresh empty directories and replaced native node identities.
        self.publish(true);
    }
    pub(super) fn check_root(&self) -> bool {
        let generation = self.generation.load(Ordering::Acquire);
        let error = paths::root_is_current(&self.root.path, self.root.identity).err();
        if let Some(error) = error {
            let warning = FileError::new("workspaceIndexRead", error.detail);
            let mut changed = false;
            if let Ok(mut state) = self.state.lock() {
                if self.cancelled(generation) {
                    return false;
                }
                changed = state
                    .read_warning
                    .as_ref()
                    .is_none_or(|old| old.code != warning.code || old.detail != warning.detail);
                state.read_warning = Some(warning);
            }
            if changed {
                self.publish(false);
            }
            false
        } else {
            true
        }
    }
    pub fn run(self, receiver: Receiver<Signal>) {
        // Subscribe before the initial scan; changes arriving during it remain queued.
        let mut watcher = self.watch();
        self.full_scan(false);
        let mut pending = ChangeBatch::default();
        let mut deadline = None;
        let mut maintenance = Maintenance::new(Instant::now(), reconcile_interval());
        let mut root_unavailable = false;
        loop {
            if self.stop.load(Ordering::Acquire) {
                break;
            }
            match receiver.recv_timeout(Duration::from_millis(200)) {
                Ok(Signal::Stop) | Err(RecvTimeoutError::Disconnected) => break,
                Ok(Signal::Rebuild) => {
                    watcher.take();
                    watcher = self.watch();
                    self.full_scan(true);
                    pending = ChangeBatch::default();
                    deadline = None;
                }
                Ok(Signal::Event(event)) => {
                    pending.add(&self.root.path, event);
                    if !pending.is_empty() {
                        deadline = Some(Instant::now() + DEBOUNCE);
                    }
                }
                Ok(Signal::WatchError { generation, detail }) => {
                    if let Ok(mut state) = self.state.lock() {
                        if self.cancelled(generation) {
                            continue;
                        }
                        state.watch_warning = Some(FileError::new("workspaceWatch", detail));
                    }
                    pending.full_scan = true;
                    deadline = Some(Instant::now() + DEBOUNCE);
                    self.publish(false);
                }
                Err(RecvTimeoutError::Timeout) => {}
            }
            if self.overflow.swap(false, Ordering::AcqRel) {
                pending.full_scan = true;
                deadline = Some(Instant::now() + DEBOUNCE);
            }
            let (root_due, reconcile_due) = maintenance.due(Instant::now());
            if root_due {
                if !self.check_root() {
                    watcher.take();
                    root_unavailable = true;
                } else if root_unavailable {
                    root_unavailable = false;
                    watcher = self.watch();
                    if watcher.is_some() {
                        self.full_scan(true);
                    }
                }
            }
            if reconcile_due {
                // Windows notify cannot reliably expose buffer loss; rebuild the bounded catalog
                // and visible tree every 60 seconds, on this same serial worker.
                watcher.take();
                watcher = self.watch();
                self.full_scan(true);
            }
            if deadline.is_some_and(|deadline| Instant::now() >= deadline) {
                let batch = std::mem::take(&mut pending);
                deadline = None;
                self.apply(batch);
            }
        }
        drop(watcher);
    }
}
