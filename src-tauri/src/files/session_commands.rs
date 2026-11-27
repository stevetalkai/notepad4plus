use super::{
    commands::check_window,
    session_store::{OpenTabsSession, StoredSession, StoredTab},
    storage, DocumentFile, FileError, FileSessions, MAX_OPEN_DOCUMENTS,
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use tauri::{State, WebviewWindow};

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum SessionItemRequest {
    Draft {
        id: String,
        name: String,
        pinned: bool,
        version: Option<String>,
        contents: super::drafts::Contents,
    },
    File {
        id: String,
        name: String,
        pinned: bool,
    },
    Untitled {
        id: String,
        name: String,
        text: String,
        #[serde(rename = "savedText")]
        saved_text: String,
        encoding: String,
        eol: String,
        pinned: bool,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SessionRequest {
    pub active_id: Option<String>,
    pub items: Vec<SessionItemRequest>,
    #[serde(default)]
    pub view: Option<serde_json::Value>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoredDocument {
    id: String,
    name: String,
    path: Option<String>,
    text: String,
    saved_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    draft: Option<super::drafts::DraftRef>,
    stream_bytes: Option<u64>,
    streamed: bool,
    restore_dirty: bool,
    read_only_in_editor: bool,
    encoding: String,
    eol: Option<String>,
    bom: bool,
    version: Option<String>,
    pinned: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreResult {
    documents: Vec<RestoredDocument>,
    view: Option<serde_json::Value>,
    active_id: Option<String>,
    warning: Option<String>,
}

pub(super) fn capture(
    state: &FileSessions,
    request: SessionRequest,
) -> Result<StoredSession, FileError> {
    if request.items.len() > MAX_OPEN_DOCUMENTS {
        return Err(FileError::new("tabLimit", "session"));
    }
    let records = state
        .0
        .lock()
        .map_err(|_| FileError::new("state", "file state unavailable"))?;
    let mut ids = HashSet::new();
    let mut items = vec![];
    let mut selected = 0;
    let mut tab_ids = Vec::new();
    for (index, item) in request.items.into_iter().enumerate() {
        let (id, stored) = match item {
            SessionItemRequest::Draft {
                id,
                name,
                pinned,
                version,
                contents,
            } => {
                let record = records.get(&id);
                if record.is_some_and(|r| Some(&r.version) != version.as_ref()) {
                    return Err(FileError::new("documentChanged", &id));
                }
                let path = record.filter(|r| !r.path_uncertain).map(|r| r.path.clone());
                let bom = record.is_some_and(|r| r.bom);
                (
                    id,
                    StoredTab::Draft {
                        path,
                        name,
                        pinned,
                        version,
                        bom,
                        contents,
                    },
                )
            }
            SessionItemRequest::File { id, name, pinned } => {
                let record = records
                    .get(&id)
                    .ok_or_else(|| FileError::new("missingDocument", &id))?;
                (
                    id,
                    StoredTab::File {
                        path: record.path.clone(),
                        name,
                        pinned,
                    },
                )
            }
            SessionItemRequest::Untitled {
                id,
                name,
                text,
                saved_text,
                encoding,
                eol,
                pinned,
            } => {
                if records.contains_key(&id) {
                    return Err(FileError::new(
                        "session",
                        "file cannot be recorded as a draft",
                    ));
                }
                (
                    id,
                    StoredTab::Untitled {
                        name,
                        text,
                        saved_text,
                        encoding,
                        eol,
                        pinned,
                    },
                )
            }
        };
        if request.active_id.as_ref() == Some(&id) {
            selected = index;
        }
        tab_ids.push(id.clone());
        if !ids.insert(id) {
            return Err(FileError::new("session", "duplicate tab"));
        }
        items.push(stored);
    }
    let session = StoredSession {
        version: 1,
        active_index: selected,
        view: request.view,
        tab_ids,
        items,
    };
    session.validate()?;
    Ok(session)
}

pub(super) fn restore(
    state: &FileSessions,
    store: &mut super::session_store::SessionStore,
) -> Result<RestoreResult, FileError> {
    if store.restored {
        return Err(FileError::new("session", "session already restored"));
    }
    let mut records = state
        .0
        .lock()
        .map_err(|_| FileError::new("state", "file state unavailable"))?;
    if !records.is_empty() {
        return Err(FileError::new(
            "session",
            "restore must precede opening documents",
        ));
    }
    let mut result = RestoreResult {
        documents: vec![],
        view: None,
        active_id: None,
        warning: store.warning.clone(),
    };
    let loaded = store.loaded.take();
    let mut selected = 0;
    if let Some(loaded) = loaded {
        let mut mapping = std::collections::HashMap::new();
        for (index, item) in loaded.items.into_iter().enumerate() {
            let id = uuid::Uuid::new_v4().to_string();
            let restored = match item {
                StoredTab::Draft {
                    path,
                    name,
                    pinned,
                    version,
                    bom,
                    contents,
                } => {
                    // Keep the version the user actually edited. Ordinary Save must
                    // still detect any newer bytes written while the app was closed.
                    let current = path
                        .and_then(|p| storage::read_external_document(&p, None).ok())
                        .map(|(mut record, _)| {
                            record.version = version.clone().unwrap_or_default();
                            record.encoding = contents.encoding.clone();
                            record.bom = bom;
                            let path = record.path.to_string_lossy().into_owned();
                            records.insert(id.clone(), record);
                            path
                        });
                    Some(RestoredDocument {
                        id,
                        name,
                        pinned,
                        version: current.as_ref().and(version),
                        path: current,
                        bom,
                        text: contents.text.unwrap_or_default(),
                        draft: contents.draft,
                        encoding: contents.encoding,
                        eol: Some(contents.eol),
                        stream_bytes: None,
                        streamed: contents.streamed,
                        restore_dirty: true,
                        read_only_in_editor: false,
                        saved_text: None,
                    })
                }
                StoredTab::File { path, pinned, .. } => match storage::read_document(&path, None) {
                    Ok((record, text))
                        if !records
                            .values()
                            .any(|existing| existing.path == record.path) =>
                    {
                        let file = DocumentFile::from_record(id.clone(), &record, text);
                        records.insert(id.clone(), record);
                        Some(RestoredDocument {
                            id,
                            name: file.name,
                            path: Some(file.path),
                            text: file.text,
                            saved_text: None,
                            draft: None,
                            stream_bytes: file.stream_bytes,
                            streamed: file.stream_bytes.is_some(),
                            restore_dirty: false,
                            read_only_in_editor: file.read_only_in_editor,
                            encoding: file.encoding,
                            eol: None,
                            bom: file.bom,
                            version: Some(file.version),
                            pinned,
                        })
                    }
                    Ok(_) => None,
                    Err(error) => {
                        let warning = format!("{}: {}", path.display(), error.detail);
                        result.warning = Some(match result.warning {
                            Some(previous) => format!("{previous}\n{warning}"),
                            None => warning,
                        });
                        None
                    }
                },
                StoredTab::Untitled {
                    name,
                    text,
                    saved_text,
                    encoding,
                    eol,
                    pinned,
                } => Some(RestoredDocument {
                    id,
                    name,
                    path: None,
                    text,
                    saved_text: Some(saved_text),
                    draft: None,
                    stream_bytes: None,
                    streamed: false,
                    restore_dirty: false,
                    read_only_in_editor: false,
                    encoding,
                    eol: Some(eol),
                    bom: false,
                    version: None,
                    pinned,
                }),
            };
            if let Some(document) = restored {
                if let Some(old) = loaded.tab_ids.get(index) {
                    mapping.insert(old.clone(), document.id.clone());
                }
                if index == loaded.active_index {
                    result.active_id = Some(document.id.clone());
                }
                result.documents.push(document);
            }
        }
        if let Some(mut view) = loaded.view {
            if let Some(groups) = view.get_mut("groups").and_then(|v| v.as_object_mut()) {
                for id in groups.values_mut() {
                    *id = serde_json::json!(id.as_str().and_then(|s| mapping.get(s)));
                }
            }
            if let Some(c) = view.get_mut("comparison").and_then(|v| v.as_object_mut()) {
                for key in ["originalId", "modifiedId", "sourceDocumentId"] {
                    if let Some(id) = c.get_mut(key) {
                        *id = serde_json::json!(id.as_str().and_then(|s| mapping.get(s)));
                    }
                }
            }
            result.view = Some(view);
        }
        selected = loaded
            .active_index
            .min(result.documents.len().saturating_sub(1));
    }
    if result.active_id.is_none() {
        result.active_id = result.documents.get(selected).map(|doc| doc.id.clone());
    }
    store.restored = true;
    Ok(result)
}

#[tauri::command(async)]
pub fn restore_open_tabs(
    window: WebviewWindow,
    state: State<'_, FileSessions>,
    store: State<'_, OpenTabsSession>,
    drafts: State<'_, super::drafts::Drafts>,
) -> Result<RestoreResult, FileError> {
    check_window(&window)?;
    let mut store = store
        .0
        .lock()
        .map_err(|_| FileError::new("state", "session unavailable"))?;
    if store.restored {
        return Err(FileError::new("session", "session already restored"));
    }
    if let Some(session) = &store.loaded {
        let mut keep = HashSet::new();
        for tab in &session.items {
            if let StoredTab::Draft { contents, .. } = tab {
                if let Some(d) = &contents.draft {
                    drafts.verify(d)?;
                    keep.insert(d.token);
                }
            }
        }
        drafts.clean_previous(&keep);
        drafts.retain(true, keep);
    }
    restore(&state, &mut store)
}

#[tauri::command(async)]
pub fn save_open_tabs(
    window: WebviewWindow,
    state: State<'_, FileSessions>,
    store: State<'_, OpenTabsSession>,
    drafts: State<'_, super::drafts::Drafts>,
    request: SessionRequest,
) -> Result<(), FileError> {
    check_window(&window)?;
    let session = capture(&state, request)?;
    let mut keep = HashSet::new();
    for tab in &session.items {
        if let StoredTab::Draft { contents, .. } = tab {
            if let Some(d) = &contents.draft {
                drafts.verify(d)?;
                keep.insert(d.token);
            }
        }
    }
    store
        .0
        .lock()
        .map_err(|_| FileError::new("state", "session unavailable"))?
        .save(&session)?;
    drafts.retain(true, keep);
    Ok(())
}
