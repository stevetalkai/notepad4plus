use super::{
    index_catalog::Catalog,
    index_models::{FindRequest, FindResult, IndexSnapshot, INDEX_LIMIT},
    index_scan::IndexRoot,
};
use crate::files::FileError;
use notify::Event;
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc::{sync_channel, SyncSender, TrySendError},
        Arc, Mutex,
    },
};

pub(super) type IndexEmitter = Arc<dyn Fn(IndexSnapshot) + Send + Sync>;

pub enum Signal {
    Event(Event),
    WatchError { generation: u64, detail: String },
    Rebuild,
    Stop,
}

pub struct IndexState {
    pub catalog: Catalog,
    pub is_scanning: bool,
    pub read_warning: Option<FileError>,
    pub watch_warning: Option<FileError>,
}

impl IndexState {
    pub fn snapshot(&self, root: &IndexRoot, tree_changed: bool) -> IndexSnapshot {
        IndexSnapshot {
            workspace_id: root.id.clone(),
            revision: self.catalog.revision,
            is_scanning: self.is_scanning,
            indexed_count: self.catalog.len(),
            limit: INDEX_LIMIT,
            is_truncated: self.catalog.truncated,
            extensions: self.catalog.extensions(),
            tree_changed,
            warnings: self
                .watch_warning
                .iter()
                .chain(self.read_warning.iter())
                .cloned()
                .collect(),
        }
    }
}

pub struct IndexController {
    pub root: IndexRoot,
    pub state: Arc<Mutex<IndexState>>,
    pub stop: Arc<AtomicBool>,
    pub generation: Arc<AtomicU64>,
    pub overflow: Arc<AtomicBool>,
    pub sender: SyncSender<Signal>,
}

impl IndexController {
    #[cfg(any(test, feature = "test-support"))]
    pub fn manual(root: IndexRoot, limit: usize) -> Arc<Self> {
        let (sender, _) = sync_channel(1024);
        Arc::new(Self {
            state: Arc::new(Mutex::new(IndexState {
                catalog: Catalog::new(&root.path, limit),
                is_scanning: false,
                read_warning: None,
                watch_warning: None,
            })),
            root,
            stop: Arc::new(AtomicBool::new(false)),
            generation: Arc::new(AtomicU64::new(1)),
            overflow: Arc::new(AtomicBool::new(false)),
            sender,
        })
    }
    pub fn new(root: IndexRoot, emitter: IndexEmitter) -> Arc<Self> {
        let state = Arc::new(Mutex::new(IndexState {
            catalog: Catalog::new(&root.path, INDEX_LIMIT),
            is_scanning: true,
            read_warning: None,
            watch_warning: None,
        }));
        Self::with_state(root, state, emitter)
    }

    pub fn restart(previous: &Self, emitter: IndexEmitter) -> Arc<Self> {
        previous.cancel();
        // The same root keeps its opaque file IDs and monotonically increasing revision.
        Self::with_state(previous.root.clone(), previous.state.clone(), emitter)
    }

    fn with_state(
        root: IndexRoot,
        state: Arc<Mutex<IndexState>>,
        emitter: IndexEmitter,
    ) -> Arc<Self> {
        let (sender, receiver) = sync_channel(1024);
        if let Ok(mut current) = state.lock() {
            current.is_scanning = true;
            current.watch_warning = None;
        }
        let controller = Arc::new(Self {
            state,
            root,
            stop: Arc::new(AtomicBool::new(false)),
            generation: Arc::new(AtomicU64::new(1)),
            overflow: Arc::new(AtomicBool::new(false)),
            sender,
        });
        // The worker owns shared fields, never the controller: releasing the root cancels it.
        let worker = super::index_worker::Worker::new(&controller, emitter);
        if let Err(error) = std::thread::Builder::new()
            .name("workspace-index".into())
            .spawn(move || worker.run(receiver))
        {
            if let Ok(mut state) = controller.state.lock() {
                if !controller.stop.load(Ordering::Acquire) {
                    state.is_scanning = false;
                    state.read_warning =
                        Some(FileError::new("workspaceIndexRead", error.to_string()));
                }
            }
        }
        controller
    }

    pub fn rebuild(&self) -> bool {
        self.generation.fetch_add(1, Ordering::AcqRel);
        if let Ok(mut state) = self.state.lock() {
            state.is_scanning = true;
        }
        match self.sender.try_send(Signal::Rebuild) {
            Ok(()) => true,
            Err(TrySendError::Full(_)) => {
                self.overflow.store(true, Ordering::Release);
                true
            }
            Err(TrySendError::Disconnected(_)) => false,
        }
    }

    pub fn snapshot(&self) -> Result<IndexSnapshot, FileError> {
        self.state
            .lock()
            .map(|state| state.snapshot(&self.root, false))
            .map_err(|_| FileError::new("state", "index state unavailable"))
    }

    pub fn find(&self, request: &FindRequest) -> Result<FindResult, FileError> {
        self.state
            .lock()
            .map_err(|_| FileError::new("state", "index state unavailable"))?
            .catalog
            .find(request)
    }

    pub fn path(&self, id: &str) -> Result<PathBuf, FileError> {
        self.state
            .lock()
            .map_err(|_| FileError::new("state", "index state unavailable"))?
            .catalog
            .path(id)
    }

    pub fn cancel(&self) {
        self.stop.store(true, Ordering::Release);
        let _ = self.sender.try_send(Signal::Stop);
    }
}

impl Drop for IndexController {
    fn drop(&mut self) {
        self.cancel();
    }
}
