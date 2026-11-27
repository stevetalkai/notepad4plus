use super::{
    models::*,
    paths::{error, AssetFile, Directory},
    references,
};
use crate::files::{FileError, FileSessions};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, Weak,
    },
};

#[derive(Default)]
pub struct MarkdownPreviewState {
    closed: AtomicBool,
    registry: Mutex<Registry>,
}
#[derive(Default)]
struct Registry {
    contexts: HashMap<String, Arc<Context>>,
    documents: HashMap<(String, PathBuf), Weak<DocumentAccess>>,
}
struct DocumentAccess {
    directory: Directory,
    memory: Mutex<AccessMemory>,
}
#[derive(Default)]
struct AccessMemory {
    attempted: HashSet<PathBuf>,
    grants: Vec<Directory>,
}
pub(super) struct Context {
    pub id: String,
    pub request_id: String,
    pub document_id: Option<String>,
    pub path: Option<PathBuf>,
    pub closed: AtomicBool,
    choosing: AtomicBool,
    access: Option<Arc<DocumentAccess>>,
    entries: Mutex<Vec<Entry>>,
    public_images: Vec<ImageSource>,
}
type SharedAsset = Result<Arc<Mutex<AssetFile>>, FileError>;
type OpenedAssets = HashMap<PathBuf, (String, SharedAsset)>;

struct Entry {
    reference: String,
    fragment: String,
    path: PathBuf,
    token: String,
    file: SharedAsset,
}
pub(super) enum RegisteredImage {
    Local(Arc<Mutex<AssetFile>>),
    Public(String),
}
pub(super) struct Choice(pub Arc<Context>);
impl Drop for Choice {
    fn drop(&mut self) {
        self.0.choosing.store(false, Ordering::Release);
    }
}

pub(super) fn document_path(files: &FileSessions, id: &str) -> Result<PathBuf, FileError> {
    let records = files
        .0
        .lock()
        .map_err(|_| error("markdownPreviewUnavailable"))?;
    let record = records
        .get(id)
        .ok_or_else(|| error("markdownPreviewUnavailable"))?;
    record
        .require_safe_path()
        .map_err(|_| error("markdownPreviewChanged"))?;
    Ok(record.path.clone())
}
impl MarkdownPreviewState {
    pub(super) fn prepare(
        &self,
        files: &FileSessions,
        request: &PrepareRequest,
    ) -> Result<AssetResponse, FileError> {
        if self.closed.load(Ordering::Acquire) || request.request_id.is_empty() {
            return Err(error("markdownPreviewUnavailable"));
        }
        // An unsaved draft has no directory: it registers only public images.
        let saved = request
            .document_id
            .as_deref()
            .map(|id| document_path(files, id).map(|path| (id.to_string(), path)))
            .transpose()?;
        let path = saved.as_ref().map(|(_, path)| path.clone());
        let parent = match &path {
            Some(path) => Some(
                path.parent()
                    .ok_or_else(|| error("markdownPreviewUnavailable"))?,
            ),
            None => None,
        };
        let access = match (saved, parent) {
            (Some(key), Some(parent)) => {
                let mut registry = self
                    .registry
                    .lock()
                    .map_err(|_| error("markdownPreviewUnavailable"))?;
                registry
                    .documents
                    .retain(|_, value| value.strong_count() > 0);
                if let Some(current) = registry.documents.get(&key).and_then(Weak::upgrade) {
                    current.directory.verify()?;
                    Some(current)
                } else {
                    let current = Arc::new(DocumentAccess {
                        directory: Directory::open(parent)?,
                        memory: Mutex::default(),
                    });
                    registry.documents.insert(key, Arc::downgrade(&current));
                    Some(current)
                }
            }
            _ => None,
        };
        let mut entries = Vec::new();
        let mut opened: OpenedAssets = HashMap::new();
        let mut reference_urls: BTreeMap<String, String> =
            references::image_references(&request.text)
                .into_iter()
                .map(|reference| (reference.clone(), reference))
                .collect();
        for reference in super::rendered_references::image_references(&request.text) {
            if let Some(legacy) = reference.legacy_inline_key {
                reference_urls.insert(legacy, reference.rendered.clone());
            }
            reference_urls.insert(reference.raw, reference.rendered.clone());
            reference_urls.insert(reference.rendered.clone(), reference.rendered);
        }
        let mut public_images = BTreeMap::new();
        for (reference, rendered) in reference_urls {
            if let Some(url) = super::image_copy::public_url(&rendered) {
                public_images
                    .entry(url.clone())
                    .or_insert_with(|| ImageSource {
                        reference: uuid::Uuid::new_v4().to_string(),
                        url,
                        is_local: false,
                    });
                continue;
            }
            let Some(image_path) =
                parent.and_then(|parent| references::local_path(&rendered, parent))
            else {
                continue;
            };
            let (token, file) = opened
                .entry(image_path.clone())
                .or_insert_with(|| {
                    (
                        uuid::Uuid::new_v4().to_string(),
                        AssetFile::open(&image_path).map(|file| Arc::new(Mutex::new(file))),
                    )
                })
                .clone();
            entries.push(Entry {
                reference,
                fragment: references::fragment(&rendered).to_string(),
                path: image_path,
                token,
                file,
            });
        }
        entries.sort_by(|left, right| {
            left.path
                .cmp(&right.path)
                .then(left.reference.cmp(&right.reference))
        });
        let context = Arc::new(Context {
            id: uuid::Uuid::new_v4().to_string(),
            request_id: request.request_id.clone(),
            document_id: request.document_id.clone(),
            path,
            closed: AtomicBool::new(false),
            choosing: AtomicBool::new(false),
            access,
            entries: Mutex::new(entries),
            public_images: public_images.into_values().collect(),
        });
        context.verify(files)?;
        let response = context.response(false)?;
        let mut registry = self
            .registry
            .lock()
            .map_err(|_| error("markdownPreviewUnavailable"))?;
        if self.closed.load(Ordering::Acquire) {
            return Err(error("markdownPreviewUnavailable"));
        }
        registry.contexts.insert(context.id.clone(), context);
        Ok(response)
    }
    pub(super) fn context(
        &self,
        id: &str,
        request_id: Option<&str>,
    ) -> Result<Arc<Context>, FileError> {
        if self.closed.load(Ordering::Acquire) {
            return Err(error("markdownPreviewUnavailable"));
        }
        let registry = self
            .registry
            .lock()
            .map_err(|_| error("markdownPreviewUnavailable"))?;
        let context = registry
            .contexts
            .get(id)
            .ok_or_else(|| error("markdownPreviewChanged"))?;
        if context.closed.load(Ordering::Acquire)
            || request_id.is_some_and(|id| id != context.request_id)
        {
            return Err(error("markdownPreviewChanged"));
        }
        Ok(context.clone())
    }
    pub(super) fn release(&self, id: &str, request_id: &str) -> Result<(), FileError> {
        let mut registry = self
            .registry
            .lock()
            .map_err(|_| error("markdownPreviewUnavailable"))?;
        if let Some(context) = registry.contexts.get(id) {
            if context.request_id != request_id {
                return Err(error("markdownPreviewChanged"));
            }
            context.closed.store(true, Ordering::Release);
            registry.contexts.remove(id);
        }
        registry
            .documents
            .retain(|_, value| value.strong_count() > 0);
        Ok(())
    }
    pub fn shutdown(&self) {
        self.closed.store(true, Ordering::Release);
        let mut registry = self.registry.lock().unwrap_or_else(|e| e.into_inner());
        for context in registry.contexts.values() {
            context.closed.store(true, Ordering::Release);
        }
        registry.contexts.clear();
        registry.documents.clear();
    }
}
impl Context {
    #[cfg(test)]
    pub(super) fn set_test_error(&self, reference: &str, code: &'static str) {
        self.entries
            .lock()
            .unwrap()
            .iter_mut()
            .find(|entry| entry.reference == reference)
            .unwrap()
            .file = Err(error(code));
    }
    pub(super) fn verify(&self, files: &FileSessions) -> Result<(), FileError> {
        if self.closed.load(Ordering::Acquire)
            || self
                .document_id
                .as_deref()
                .map(|id| document_path(files, id))
                .transpose()?
                != self.path
        {
            return Err(error("markdownPreviewChanged"));
        }
        if let Some(access) = &self.access {
            access.directory.verify()?;
        }
        Ok(())
    }
    pub(super) fn response(&self, cancelled: bool) -> Result<AssetResponse, FileError> {
        if self.closed.load(Ordering::Acquire) {
            return Err(error("markdownPreviewChanged"));
        }
        let mut entries = self
            .entries
            .lock()
            .map_err(|_| error("markdownPreviewUnavailable"))?;
        let memory = self
            .access
            .as_ref()
            .map(|access| access.memory.lock())
            .transpose()
            .map_err(|_| error("markdownPreviewUnavailable"))?;
        let mut image_urls = BTreeMap::new();
        let mut image_sources: BTreeMap<String, ImageSource> = self
            .public_images
            .iter()
            .map(|source| (source.reference.clone(), source.clone()))
            .collect();
        let mut warnings = Vec::new();
        let mut needed = false;
        for entry in &mut *entries {
            if let Ok(file) = &entry.file {
                let checked = file
                    .lock()
                    .map_err(|_| error("markdownPreviewUnavailable"))?
                    .metadata();
                if let Err(error) = checked {
                    entry.file = Err(error);
                }
            }
            match &entry.file {
                Ok(_) => {
                    image_sources
                        .entry(entry.token.clone())
                        .or_insert_with(|| ImageSource {
                            reference: entry.token.clone(),
                            url: format!(
                                "{}/{}/{}",
                                super::protocol::base_url(),
                                self.id,
                                entry.token
                            ),
                            is_local: true,
                        });
                    image_urls.insert(
                        entry.reference.clone(),
                        format!(
                            "{}/{}/{}{}",
                            super::protocol::base_url(),
                            self.id,
                            entry.token,
                            entry.fragment
                        ),
                    );
                }
                Err(error) => {
                    warnings.push(AssetWarning {
                        reference: entry.reference.clone(),
                        code: error.code,
                    });
                    needed |= error.code == "markdownPreviewPermissionDenied"
                        && memory.as_ref().is_some_and(|memory| {
                            !memory
                                .attempted
                                .iter()
                                .any(|path| entry.path.starts_with(path))
                        });
                }
            }
        }
        Ok(AssetResponse {
            context_id: self.id.clone(),
            request_id: self.request_id.clone(),
            image_urls,
            image_sources: image_sources.into_values().collect(),
            base_url: None,
            warnings,
            authorization_needed: needed,
            cancelled,
        })
    }
    pub(super) fn choose(self: &Arc<Self>, files: &FileSessions) -> Result<Choice, FileError> {
        self.verify(files)?;
        self.choosing
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| error("markdownPreviewUnavailable"))?;
        Ok(Choice(self.clone()))
    }
    pub(super) fn permission_candidate(
        &self,
    ) -> Result<Option<(PathBuf, PathBuf, String)>, FileError> {
        let Some(access) = &self.access else {
            return Ok(None);
        };
        let entries = self
            .entries
            .lock()
            .map_err(|_| error("markdownPreviewUnavailable"))?;
        let mut memory = access
            .memory
            .lock()
            .map_err(|_| error("markdownPreviewUnavailable"))?;
        for entry in &*entries {
            if entry
                .file
                .as_ref()
                .err()
                .is_none_or(|error| error.code != "markdownPreviewPermissionDenied")
                || memory
                    .attempted
                    .iter()
                    .any(|path| entry.path.starts_with(path))
            {
                continue;
            }
            let suggested = if entry.path.starts_with(&access.directory.path) {
                access.directory.path.clone()
            } else {
                entry
                    .path
                    .parent()
                    .ok_or_else(|| error("markdownPreviewUnavailable"))?
                    .to_path_buf()
            };
            memory.attempted.insert(suggested.clone());
            return Ok(Some((
                suggested,
                entry.path.clone(),
                entry.reference.clone(),
            )));
        }
        Ok(None)
    }
    pub(super) fn grant(
        &self,
        files: &FileSessions,
        selected: &Path,
        image: &Path,
    ) -> Result<(), FileError> {
        self.verify(files)?;
        let access = self
            .access
            .as_ref()
            .ok_or_else(|| error("markdownPreviewUnavailable"))?;
        if !image.starts_with(selected) {
            return Err(error("markdownPreviewUnavailable"));
        }
        let directory = Directory::open(selected)?;
        directory.verify()?;
        {
            let mut memory = access
                .memory
                .lock()
                .map_err(|_| error("markdownPreviewUnavailable"))?;
            // Never renew the identity of an existing grant implicitly.
            for old in &memory.grants {
                if old.path == directory.path {
                    old.verify()?;
                }
            }
            memory.attempted.insert(directory.path.clone());
            memory.grants.push(directory);
        }
        let mut entries = self
            .entries
            .lock()
            .map_err(|_| error("markdownPreviewUnavailable"))?;
        for entry in &mut *entries {
            if entry.path.starts_with(selected)
                && entry
                    .file
                    .as_ref()
                    .err()
                    .is_some_and(|error| error.code == "markdownPreviewPermissionDenied")
            {
                entry.file = AssetFile::open(&entry.path).map(|file| Arc::new(Mutex::new(file)));
            }
        }
        self.verify(files)
    }
    pub(super) fn asset(&self, token: &str) -> Result<Arc<Mutex<AssetFile>>, FileError> {
        if self.closed.load(Ordering::Acquire) {
            return Err(error("markdownPreviewChanged"));
        }
        let entries = self
            .entries
            .lock()
            .map_err(|_| error("markdownPreviewUnavailable"))?;
        entries
            .iter()
            .find(|entry| entry.token == token)
            .ok_or_else(|| error("markdownPreviewMissing"))?
            .file
            .clone()
    }
    /// Copy and reveal accept only a source registered by this render.
    pub(super) fn image_source(&self, reference: &str) -> Result<RegisteredImage, FileError> {
        if self.closed.load(Ordering::Acquire) {
            return Err(error("markdownPreviewChanged"));
        }
        let entries = self
            .entries
            .lock()
            .map_err(|_| error("markdownPreviewUnavailable"))?;
        if let Some(entry) = entries.iter().find(|entry| entry.token == reference) {
            return entry.file.clone().map(RegisteredImage::Local);
        }
        self.public_images
            .iter()
            .find(|image| image.reference == reference)
            .map(|image| RegisteredImage::Public(image.url.clone()))
            .ok_or_else(|| error("markdownPreviewMissing"))
    }
}
