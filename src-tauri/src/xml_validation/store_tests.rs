use super::*;

fn root() -> (tempfile::TempDir, PathBuf) {
    let temp = tempfile::tempdir().unwrap();
    let root = std::fs::canonicalize(temp.path()).unwrap();
    (temp, root)
}
fn rule(root: &std::path::Path, name: &str) -> FileGrant {
    let path = root.join(name);
    std::fs::write(&path, "<!ELEMENT root EMPTY>").unwrap();
    grant_file(&path).unwrap()
}

#[test]
fn xml_adapter_store_roundtrip_has_one_last_rule_and_clear_preserves_directories() {
    let (_temp, root) = root();
    let path = root.join("access.json");
    let first = rule(&root, "one.xsd");
    let second = rule(&root, "two.dtd");
    let directory = grant_directory(&root).unwrap();
    let mut store = AccessStore::new(Some(path.clone()));
    store.authorize(directory.clone()).unwrap();
    store.remember(first).unwrap();
    store.remember(second.clone()).unwrap();
    let restored = AccessStore::new(Some(path.clone())).restore();
    assert_eq!(restored.rule, Some(second));
    assert_eq!(restored.directories, vec![directory.clone()]);
    store.clear().unwrap();
    let restored = AccessStore::new(Some(path)).restore();
    assert!(restored.rule.is_none());
    assert_eq!(restored.directories, vec![directory]);
}

#[test]
fn xml_adapter_store_damaged_bytes_preserved_with_usable_memory_selection() {
    let (_temp, root) = root();
    let path = root.join("access.json");
    std::fs::write(&path, b"{broken").unwrap();
    let selected = rule(&root, "new.dtd");
    let mut store = AccessStore::new(Some(path.clone()));
    assert_eq!(store.warning().unwrap().code, "store_read_failed");
    assert_eq!(
        store.remember(selected.clone()).unwrap_err().code,
        "store_read_failed"
    );
    let restored = store.restore();
    assert_eq!(restored.rule, Some(selected));
    assert_eq!(std::fs::read(&path).unwrap(), b"{broken");
    assert!(AccessStore::new(Some(path)).restore().rule.is_none());
}

#[test]
fn xml_adapter_store_external_change_is_preserved_and_clear_reports_persistence_failure() {
    let (_temp, root) = root();
    let path = root.join("access.json");
    let selected = rule(&root, "selected.xsd");
    let mut store = AccessStore::new(Some(path.clone()));
    store.remember(selected).unwrap();
    let external = b"{external state}";
    std::fs::write(&path, external).unwrap();
    assert_eq!(store.clear().unwrap_err().code, "store_changed");
    assert!(store.restore().rule.is_none());
    assert_eq!(std::fs::read(path).unwrap(), external);
}

#[test]
fn xml_adapter_store_replaced_rule_keeps_display_identity_without_reauthorization() {
    let (_temp, root) = root();
    let path = root.join("access.json");
    let selected = rule(&root, "old.dtd");
    let mut store = AccessStore::new(Some(path.clone()));
    store.remember(selected.clone()).unwrap();
    let replacement = root.join("replacement.dtd");
    std::fs::write(&replacement, "<!ELEMENT changed EMPTY>").unwrap();
    std::fs::rename(&replacement, &selected.path).unwrap();
    let restored = AccessStore::new(Some(path)).restore();
    assert!(restored.rule.is_none());
    assert_eq!(restored.unavailable_rule, Some(selected));
}
