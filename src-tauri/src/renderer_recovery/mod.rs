use crate::files::{FileError, FileSessions};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{Manager, State, WebviewWindow};

mod platform;
const MAX_BYTES: usize = 256 * 1024 * 1024;

#[derive(Default)]
struct RecoveryData {
    generation: u64,
    sequence: u64,
    recovering: bool,
    documents: HashMap<String, CachedValue>,
    order: Vec<String>,
    active_id: Option<String>,
    view: HashMap<String, CachedValue>,
    crashes: VecDeque<Instant>,
}
#[derive(Default)]
pub struct RendererRecovery(Mutex<RecoveryData>);
#[derive(Clone)]
struct CachedValue {
    value: Arc<Value>,
    bytes: usize,
}
impl CachedValue {
    fn new(value: Value) -> Self {
        let bytes = value.to_string().len();
        Self {
            value: Arc::new(value),
            bytes,
        }
    }
}

pub fn configure(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    let builder = builder.manage(RendererRecovery::default());
    #[cfg(target_os = "macos")]
    let builder = builder.on_web_content_process_terminate(|webview| {
        if let Some(window) = webview.app_handle().get_webview_window(webview.label()) {
            recover(&window);
        }
    });
    builder
}

pub fn install(app: &tauri::App) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window("main") {
        platform::install(&window)?;
    }
    Ok(())
}

fn may_reload(crashes: &mut VecDeque<Instant>, now: Instant) -> bool {
    while crashes
        .front()
        .is_some_and(|time| now.duration_since(*time) >= Duration::from_secs(60))
    {
        crashes.pop_front();
    }
    if crashes.len() >= 3 {
        return false;
    }
    crashes.push_back(now);
    true
}

pub(super) fn recover(window: &WebviewWindow) {
    if window.label() != "main" {
        return;
    }
    let state = window.state::<RendererRecovery>();
    let reload = state
        .0
        .lock()
        .map(|mut data| {
            if may_reload(&mut data.crashes, Instant::now()) {
                data.recovering = true;
                true
            } else {
                false
            }
        })
        .unwrap_or(false);
    if reload {
        let _ = window.reload();
    }
}

fn main_window(window: &WebviewWindow) -> Result<(), FileError> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err(FileError::new("window", "main window required"))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckpointRequest {
    generation: u64,
    sequence: u64,
    documents: Vec<Value>,
    order: Vec<String>,
    active_id: Option<String>,
    view: Option<Value>,
}

#[tauri::command]
pub fn save_renderer_checkpoint(
    window: WebviewWindow,
    state: State<'_, RendererRecovery>,
    drafts: State<'_, crate::files::drafts::Drafts>,
    request: CheckpointRequest,
) -> Result<(), FileError> {
    main_window(&window)?;
    let ids: HashSet<_> = request.order.iter().cloned().collect();
    if ids.len() != request.order.len()
        || ids.len() > crate::files::MAX_OPEN_DOCUMENTS
        || ids.iter().any(|id| id.is_empty() || id.len() > 128)
    {
        return Err(FileError::new("state", "invalid recovery document list"));
    }
    let mut data = state
        .0
        .lock()
        .map_err(|_| FileError::new("state", "recovery state unavailable"))?;
    if request.generation != data.generation || request.sequence <= data.sequence {
        return Ok(());
    }
    let mut documents = data.documents.clone();
    documents.retain(|id, _| ids.contains(id));
    for document in request.documents {
        let id = document
            .get("id")
            .and_then(Value::as_str)
            .filter(|id| ids.contains(*id))
            .ok_or_else(|| FileError::new("state", "unknown recovery document"))?
            .to_owned();
        if let Some(reference) = document.get("draft").filter(|v| !v.is_null()) {
            let draft: crate::files::drafts::DraftRef =
                serde_json::from_value(reference.clone())
                    .map_err(|_| FileError::new("state", "invalid draft reference"))?;
            drafts.verify(&draft)?;
        } else {
            let can_reopen = document["path"].is_string() && document["restoreDirty"] == false;
            if !document["text"].is_string() && !can_reopen {
                return Err(FileError::new("state", "invalid recovery text"));
            }
        }
        documents.insert(id, CachedValue::new(document));
    }
    if ids.iter().any(|id| !documents.contains_key(id)) {
        return Err(FileError::new("state", "incomplete recovery document list"));
    }
    let mut view = data.view.clone();
    if let Some(update) = request.view {
        if let Some(fields) = update.as_object() {
            for (key, value) in fields {
                view.insert(key.clone(), CachedValue::new(value.clone()));
            }
        }
    }
    let bytes = documents
        .values()
        .chain(view.values())
        .map(|value| value.bytes)
        .sum::<usize>();
    if bytes > MAX_BYTES {
        return Err(FileError::new("state", "recovery snapshot is too large"));
    }
    let keep = documents
        .values()
        .filter_map(|cache| cache.value["draft"]["token"].as_str()?.parse().ok())
        .collect();
    data.documents = documents;
    data.order = request.order;
    data.active_id = request.active_id;
    data.view = view;
    data.sequence = request.sequence;
    drafts.retain(false, keep);
    Ok(())
}

#[tauri::command]
pub fn take_renderer_recovery(
    window: WebviewWindow,
    state: State<'_, RendererRecovery>,
    files: State<'_, FileSessions>,
) -> Result<Value, FileError> {
    main_window(&window)?;
    let mut data = state
        .0
        .lock()
        .map_err(|_| FileError::new("state", "recovery state unavailable"))?;
    let restore = data.recovering || data.sequence > 0;
    data.recovering = false;
    data.generation += 1;
    data.sequence = 0;
    let mut snapshot = Value::Null;
    if restore {
        let records = files
            .0
            .lock()
            .map_err(|_| FileError::new("state", "file state unavailable"))?;
        let mut documents = Vec::new();
        for id in &data.order {
            let Some(cached) = data.documents.get(id) else {
                continue;
            };
            let mut document = cached.value.as_ref().clone();
            if !document["path"].is_null() {
                let Some(record) = records.get(id) else {
                    continue;
                };
                document["path"] = json!(record.path.to_string_lossy());
                document["version"] = json!(record.version);
                if document["draft"].is_object() {
                    document["text"] = json!("");
                    document["restoreDirty"] = json!(true);
                } else if document["text"].is_null() {
                    document["text"] = json!(record.saved_text.as_ref());
                    document["streamBytes"] = json!(record.stream.as_ref().map(|s| s.bytes));
                    document["restoreDirty"] = json!(false);
                } else {
                    document["savedText"] = json!(record.saved_text.as_ref());
                    document["restoreDirty"] =
                        json!(document["text"].as_str() != Some(record.saved_text.as_ref()));
                }
            }
            documents.push(document);
        }
        let view: serde_json::Map<String, Value> = data
            .view
            .iter()
            .map(|(key, value)| (key.clone(), value.value.as_ref().clone()))
            .collect();
        snapshot = json!({ "documents": documents, "activeId": data.active_id, "view": view });
    }
    Ok(json!({ "generation": data.generation, "snapshot": snapshot }))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_three_reloads_are_allowed_per_minute() {
        let now = Instant::now();
        let mut crashes = VecDeque::new();
        assert!(may_reload(&mut crashes, now));
        assert!(may_reload(&mut crashes, now + Duration::from_secs(1)));
        assert!(may_reload(&mut crashes, now + Duration::from_secs(2)));
        assert!(!may_reload(&mut crashes, now + Duration::from_secs(3)));
        assert!(may_reload(&mut crashes, now + Duration::from_secs(60)));
    }
}
