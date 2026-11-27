use super::*;

fn arguments(values: &[&str]) -> impl Iterator<Item = OsString> {
    values
        .iter()
        .map(|value| OsString::from(*value))
        .collect::<Vec<_>>()
        .into_iter()
}

#[test]
fn worker_flag_is_exact_and_does_not_capture_normal_or_script_startup() {
    for values in [
        vec![],
        vec!["--script-worker", "abc", "1"],
        vec!["document.xml", "--xml-worker"],
    ] {
        assert_eq!(parse_arguments(arguments(&values)), Ok(None));
    }
    let id = "432153a9-43b7-4f62-8bf4-4b70f86d2f71";
    let parent = if std::process::id() == 1 { "2" } else { "1" };
    assert_eq!(
        parse_arguments(arguments(&["--xml-worker", id, parent])),
        Ok(Some((id.into(), parent.parse().unwrap())))
    );
}

#[test]
fn malformed_worker_arguments_cannot_fall_through_to_tauri() {
    let id = "432153a9-43b7-4f62-8bf4-4b70f86d2f71";
    let current = std::process::id().to_string();
    for values in [
        vec!["--xml-worker"],
        vec!["--xml-worker", "not-a-uuid", "1"],
        vec!["--xml-worker", id, "0"],
        vec!["--xml-worker", id, "-1"],
        vec!["--xml-worker", id, "4294967296"],
        vec!["--xml-worker", id, &current],
        vec!["--xml-worker", id, "1", "extra"],
    ] {
        assert_eq!(parse_arguments(arguments(&values)), Err(()));
    }
}

#[test]
fn syntax_does_not_prepare_an_unused_deleted_directory_grant() {
    let directory =
        std::env::temp_dir().join(format!("notepad-xml-unused-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&directory).unwrap();
    // Canonical spelling accommodates the development host's /var -> /private/var.
    let selected = directory.canonicalize().unwrap();
    let grant = super::super::resources::grant_directory(&selected).unwrap();
    std::fs::remove_dir(&directory).unwrap();
    let syntax = prepare_access(
        EngineMode::Syntax,
        None,
        Some(grant.clone()),
        vec![grant.clone()],
    );
    assert_eq!(syntax.unwrap().document_uri(), "urn:notepad:xml:document");
    assert!(prepare_access(EngineMode::DeclaredDTD, None, Some(grant), Vec::new()).is_err());
}
