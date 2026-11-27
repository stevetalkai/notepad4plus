// AI commands. The API key never leaves Rust: the renderer only learns
// whether one is saved and where. Requests carry an id so they can be
// cancelled; each operation adds its own overall timeout (50 or 60 s).
use super::{
    catalog::{Provider, KNOWN},
    client::{self, Configuration},
    errors::{AiError, AiFailure},
    settings::{AiSettingsStore, KeyStorage},
};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, sync::Mutex, time::Duration};
use tauri::{async_runtime::JoinHandle, State, WebviewWindow};

pub struct AiState {
    pub(crate) store: AiSettingsStore,
    requests: Mutex<HashMap<String, tauri::async_runtime::JoinHandle<()>>>,
}

impl AiState {
    pub(crate) fn new(store: AiSettingsStore) -> Self {
        Self {
            store,
            requests: Mutex::new(HashMap::new()),
        }
    }

    fn configuration(&self) -> Configuration {
        let settings = self.store.settings();
        Configuration {
            base_url: settings.base_url,
            model: settings.model,
            key: self.store.key(),
            provider: None,
        }
    }

    pub(crate) fn cancel(&self, id: &str) {
        if let Some(task) = self
            .requests
            .lock()
            .ok()
            .and_then(|mut requests| requests.remove(id))
        {
            task.abort();
        }
    }

    pub fn shutdown(&self) {
        if let Ok(mut requests) = self.requests.lock() {
            requests.drain().for_each(|(_, task)| task.abort());
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderInfo {
    id: Provider,
    default_base_url: Option<&'static str>,
    models: &'static [&'static str],
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiSettingsView {
    base_url: String,
    model: String,
    translate_target: String,
    has_key: bool,
    key_storage: KeyStorage,
    provider: Provider,
    recommended_models: &'static [&'static str],
    known_providers: Vec<ProviderInfo>,
}

fn view(state: &AiState) -> AiSettingsView {
    let settings = state.store.settings();
    let (has_key, key_storage) = state.store.key_status();
    let provider = Provider::detect(&settings.base_url);
    AiSettingsView {
        base_url: settings.base_url,
        model: settings.model,
        translate_target: settings.translate_target,
        has_key,
        key_storage,
        provider,
        recommended_models: provider.recommended_models(),
        known_providers: KNOWN
            .iter()
            .map(|provider| ProviderInfo {
                id: *provider,
                default_base_url: provider.default_base_url(),
                models: provider.recommended_models(),
            })
            .collect(),
    }
}

fn allowed(window: &WebviewWindow) -> Result<(), AiFailure> {
    // The script window forwards its actions to the main window.
    if window.label() == "main" {
        Ok(())
    } else {
        Err(AiError::Forbidden.into())
    }
}

#[tauri::command]
pub fn get_ai_settings(
    window: WebviewWindow,
    state: State<'_, AiState>,
) -> Result<AiSettingsView, AiFailure> {
    allowed(&window)?;
    Ok(view(&state))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AiSettingsUpdate {
    base_url: Option<String>,
    model: Option<String>,
    translate_target: Option<String>,
}

#[tauri::command]
pub fn save_ai_settings(
    window: WebviewWindow,
    state: State<'_, AiState>,
    request: AiSettingsUpdate,
) -> Result<AiSettingsView, AiFailure> {
    allowed(&window)?;
    state
        .store
        .update(request.base_url, request.model, request.translate_target)
        .map_err(|detail| AiError::Storage { detail })?;
    Ok(view(&state))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AiKeyUpdate {
    key: String,
}

#[tauri::command(async)]
pub fn save_ai_api_key(
    window: WebviewWindow,
    state: State<'_, AiState>,
    request: AiKeyUpdate,
) -> Result<AiSettingsView, AiFailure> {
    allowed(&window)?;
    if request.key.len() > 16 * 1024 {
        return Err(AiError::Storage {
            detail: "key too long".into(),
        }
        .into());
    }
    state.store.set_key(&request.key);
    Ok(view(&state))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AiCompletionRequest {
    request_id: String,
    system_prompt: String,
    user_text: String,
    timeout_seconds: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiCompletion {
    text: String,
    provider: Provider,
    model: String,
}

/// Runs `work` as a task registered under `id` so `cancel_ai_request` can stop it.
pub(crate) async fn tracked<T: Send + 'static>(
    state: &AiState,
    id: String,
    seconds: u64,
    work: impl std::future::Future<Output = Result<T, AiError>> + Send + 'static,
) -> Result<T, AiError> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let task: JoinHandle<()> = tauri::async_runtime::spawn(async move {
        let _ = sender.send(work.await);
    });
    if let Ok(mut requests) = state.requests.lock() {
        if let Some(previous) = requests.insert(id.clone(), task) {
            previous.abort();
        }
    }
    let result = tokio::time::timeout(Duration::from_secs(seconds), receiver).await;
    let task = state
        .requests
        .lock()
        .ok()
        .and_then(|mut requests| requests.remove(&id));
    match result {
        Ok(Ok(value)) => value,
        // The sender was dropped: the task was aborted by a cancel.
        Ok(Err(_)) => Err(AiError::Cancelled),
        Err(_) => {
            if let Some(task) = task {
                task.abort();
            }
            Err(AiError::TimedOut { seconds })
        }
    }
}

#[tauri::command]
pub async fn ai_complete(
    window: WebviewWindow,
    state: State<'_, AiState>,
    request: AiCompletionRequest,
) -> Result<AiCompletion, AiFailure> {
    allowed(&window)?;
    let configuration = state.configuration();
    let (provider, model) = (configuration.provider(), configuration.model.clone());
    let seconds = request.timeout_seconds.clamp(1, 120);
    let (system, user) = (request.system_prompt, request.user_text);
    let text = tracked(&state, request.request_id, seconds, async move {
        client::complete(&configuration, &system, &user).await
    })
    .await?;
    Ok(AiCompletion {
        text,
        provider,
        model,
    })
}

#[tauri::command]
pub fn cancel_ai_request(
    window: WebviewWindow,
    state: State<'_, AiState>,
    request_id: String,
) -> Result<(), AiFailure> {
    allowed(&window)?;
    state.cancel(&request_id);
    Ok(())
}

#[tauri::command]
pub async fn test_ai_connection(
    window: WebviewWindow,
    state: State<'_, AiState>,
) -> Result<String, AiFailure> {
    allowed(&window)?;
    let configuration = state.configuration();
    tracked(&state, "settings-test-connection".into(), 90, async move {
        client::test_connection(&configuration).await
    })
    .await
    .map_err(Into::into)
}
