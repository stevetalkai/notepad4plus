use super::*;
use crate::xml_validation::{
    resources::{grant_directory, grant_file, ResourceAccess},
    rule_choice,
};

fn fixture() -> (tempfile::TempDir, PathBuf, XmlValidationState) {
    let temp = tempfile::tempdir().unwrap();
    let root = std::fs::canonicalize(temp.path()).unwrap();
    let state = XmlValidationState::from_path(Some(root.join("access.json")));
    (temp, root, state)
}
fn file(root: &std::path::Path, name: &str) -> super::super::resources::FileGrant {
    let path = root.join(name);
    std::fs::write(&path, "<!ELEMENT root EMPTY>").unwrap();
    grant_file(&path).unwrap()
}
fn select(
    state: &XmlValidationState,
    session: &Arc<Session>,
    rule: Option<super::super::resources::FileGrant>,
    directory: Option<super::super::resources::DirectoryGrant>,
) {
    let (operation, _) = session.begin(None, true).unwrap();
    rule_choice::finish_selection(&state.core, session, operation, rule, directory).unwrap();
    session.end_choice(operation);
}

#[test]
fn xml_adapter_context_restores_once_and_new_models_follow_app_memory_selection() {
    let (_temp, root, state) = fixture();
    let first = state.context("first").unwrap();
    let first_session = state.core.session(&first.session_id).unwrap();
    select(&state, &first_session, Some(file(&root, "one.dtd")), None);
    let old = state.context("old").unwrap();
    select(&state, &first_session, Some(file(&root, "two.xsd")), None);
    assert_eq!(state.context("old").unwrap().session_id, old.session_id);
    assert_eq!(
        state.context("old").unwrap().rule_name.as_deref(),
        Some("one.dtd")
    );
    let new = state.context("new").unwrap();
    assert_eq!(new.rule_name.as_deref(), Some("two.xsd"));
    assert_eq!(new.mode, EngineMode::Xsd);
    let wire = serde_json::to_value(new).unwrap();
    assert!(wire.get("path").is_none());
    assert!(wire.get("identity").is_none());
}

#[test]
fn xml_adapter_declared_dtd_uses_first_base_with_a_different_selected_rule() {
    let (_temp, root, state) = fixture();
    let context = state.context("document").unwrap();
    let session = state.core.session(&context.session_id).unwrap();
    let base_path = root.join("base");
    let other_path = root.join("other");
    std::fs::create_dir(&base_path).unwrap();
    std::fs::create_dir(&other_path).unwrap();
    let base = grant_directory(&base_path).unwrap();
    let other = grant_directory(&other_path).unwrap();
    select(&state, &session, None, Some(base.clone()));
    select(
        &state,
        &session,
        Some(file(&other_path, "external.dtd")),
        Some(other.clone()),
    );
    session.lock().mode = EngineMode::DeclaredDTD;
    select(&state, &session, None, Some(other));
    let request = request_for(
        &session.lock(),
        uuid::Uuid::new_v4().to_string(),
        "<root/>".into(),
        EngineMode::DeclaredDTD,
    );
    assert!(request.rule.is_none());
    assert_eq!(request.base, Some(base.clone()));
    let access = ResourceAccess::prepare(request.rule, request.base, request.directories).unwrap();
    let document = reqwest::Url::parse(&access.document_uri())
        .unwrap()
        .to_file_path()
        .unwrap();
    assert_eq!(document.parent(), Some(base.path.as_path()));
    // Clearing only the rule must not reset either the base or other grants.
    let cleared = tauri::async_runtime::block_on(rule_choice::clear(&state, &session.id)).unwrap();
    assert!(cleared.rule_name.is_none());
    assert_eq!(cleared.mode, EngineMode::Syntax);
    let syntax = request_for(
        &session.lock(),
        uuid::Uuid::new_v4().to_string(),
        "<root/>".into(),
        EngineMode::Syntax,
    );
    assert!(syntax.rule.is_none() && syntax.base.is_none() && syntax.directories.is_empty());
    assert_eq!(session.lock().base, Some(base));
}

#[test]
fn xml_adapter_late_selection_and_released_session_cannot_replace_a_new_session() {
    let (_temp, root, state) = fixture();
    let first = state.context("document").unwrap();
    let session = state.core.session(&first.session_id).unwrap();
    let (operation, _) = session.begin(None, true).unwrap();
    session.close();
    assert_eq!(
        rule_choice::finish_selection(
            &state.core,
            &session,
            operation,
            Some(file(&root, "late.dtd")),
            None
        )
        .unwrap_err()
        .code,
        "cancelled"
    );
    assert!(state.core.store.lock().unwrap().restore().rule.is_none());
    let next = state.context("document").unwrap();
    assert_ne!(next.session_id, first.session_id);
    assert!(state.core.session(&first.session_id).is_err());
    state.shutdown();
    assert!(state.context("another").is_err());
}

#[test]
fn xml_adapter_invalid_unrelated_directory_filtered_without_reauthorizing_identity() {
    let (_temp, root, state) = fixture();
    let directory_path = root.join("deleted");
    std::fs::create_dir(&directory_path).unwrap();
    let old = grant_directory(&directory_path).unwrap();
    let selected = file(&root, "good.dtd");
    {
        let mut store = state.core.store.lock().unwrap();
        store.selection(Some(selected.clone()), Some(old)).unwrap();
    }
    std::fs::rename(&directory_path, root.join("old-root")).unwrap();
    std::fs::create_dir(&directory_path).unwrap();
    let context = state.context("document").unwrap();
    let session = state.core.session(&context.session_id).unwrap();
    let request = request_for(
        &session.lock(),
        uuid::Uuid::new_v4().to_string(),
        "<root/>".into(),
        EngineMode::Dtd,
    );
    assert_eq!(request.rule, Some(selected));
    assert!(request.directories.is_empty());
    assert!(ResourceAccess::prepare(request.rule, request.base, request.directories).is_ok());
}
