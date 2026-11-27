use super::{access, models::*, rule_choice, XmlValidationState};
use crate::files::FileError;
use tauri::{State, WebviewWindow};

#[tauri::command]
pub(crate) fn get_xml_context(
    window: WebviewWindow,
    state: State<'_, XmlValidationState>,
    request: ContextRequest,
) -> Result<XmlContext, FileError> {
    access::main_window(&window)?;
    state.context(&request.model_id)
}
#[tauri::command]
pub(crate) async fn clear_xml_rule(
    window: WebviewWindow,
    state: State<'_, XmlValidationState>,
    request: SessionRequest,
) -> Result<XmlContext, FileError> {
    access::main_window(&window)?;
    rule_choice::clear(&state, &request.session_id).await
}
#[tauri::command]
pub(crate) async fn start_xml_validation(
    window: WebviewWindow,
    state: State<'_, XmlValidationState>,
    request: StartRequest,
) -> Result<ValidationStatus, FileError> {
    access::main_window(&window)?;
    state.start(request).await
}
#[tauri::command]
pub(crate) fn read_xml_validation(
    window: WebviewWindow,
    state: State<'_, XmlValidationState>,
    request: RunRequest,
) -> Result<ValidationStatus, FileError> {
    access::main_window(&window)?;
    state.read(&request.session_id, &request.run_id)
}
#[tauri::command]
pub(crate) async fn cancel_xml_validation(
    window: WebviewWindow,
    state: State<'_, XmlValidationState>,
    request: RunRequest,
) -> Result<ValidationStatus, FileError> {
    access::main_window(&window)?;
    state.cancel(&request.session_id, &request.run_id).await
}
#[tauri::command]
pub(crate) async fn finish_xml_validation(
    window: WebviewWindow,
    state: State<'_, XmlValidationState>,
    request: RunRequest,
) -> Result<(), FileError> {
    access::main_window(&window)?;
    state.finish(&request.session_id, &request.run_id).await
}
#[tauri::command]
pub(crate) async fn release_xml_context(
    window: WebviewWindow,
    state: State<'_, XmlValidationState>,
    request: SessionRequest,
) -> Result<(), FileError> {
    access::main_window(&window)?;
    state.release(&request.session_id).await
}
