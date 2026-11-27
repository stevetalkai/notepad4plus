use super::*;
use crate::scripts::library::{PluginCategory, PluginKind};

fn plugin() -> StoredPlugin {
    StoredPlugin {
        id: "draft".into(),
        name: "草稿 / 中文 🐈".into(),
        summary: "完整源代码".into(),
        source: "return input; // 未启用的草稿也可分享".into(),
        is_enabled: false,
        kind: PluginKind::User,
        category: PluginCategory::General,
        updated_at: 0.0,
        is_pinned: false,
        pinned_at: None,
        shortcut_slot: None,
        extra: Default::default(),
    }
}
fn time() -> SystemTime {
    UNIX_EPOCH + Duration::from_secs(1_700_000_000)
}

#[test]
fn complete_unique_packages_survive_restart_until_seven_days() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("shares");
    let source = plugin();
    let first = prepare(&root, &source, time()).unwrap();
    let second = prepare(&root, &source, time()).unwrap();
    assert_ne!(first.path, second.path);
    let mut file = first.file.try_clone().unwrap();
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).unwrap();
    let package: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(package["kind"], "script");
    assert_eq!(package["script"]["source"], source.source);
    assert_eq!(package["script"]["summary"], source.summary);
    assert_eq!(package["script"]["name"], source.name);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            first.file.metadata().unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert_eq!(
            std::fs::metadata(first.path.parent().unwrap())
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o700
        );
    }
    let paths = [first.path.clone(), second.path.clone()];
    drop(file);
    drop(first);
    drop(second);
    cleanup(&root, time() + RETENTION - Duration::from_secs(1)).unwrap();
    assert!(paths.iter().all(|path| path.exists()));
    cleanup(&root, time() + RETENTION).unwrap();
    assert!(paths.iter().all(|path| !path.exists()));
    assert!(Store::load(&root).unwrap().records.is_empty());
}

#[test]
fn cleanup_removes_only_unchanged_managed_files_and_keeps_added_content() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("shares");
    let shared = prepare(&root, &plugin(), time()).unwrap();
    let path = shared.path.clone();
    drop(shared);
    let extra = path.parent().unwrap().join("user-note.txt");
    std::fs::write(&extra, "用户添加的文件").unwrap();
    let other = root.join("unregistered.nppscript");
    std::fs::write(&other, "无管理记录").unwrap();
    cleanup(&root, time() + RETENTION).unwrap();
    assert!(!path.exists());
    assert!(extra.exists());
    assert!(other.exists());
    assert!(Store::load(&root).unwrap().records.is_empty());

    let changed = prepare(&root, &plugin(), time()).unwrap();
    let changed_path = changed.path.clone();
    drop(changed);
    std::fs::write(&changed_path, "用户修改的内容").unwrap();
    cleanup(&root, time() + RETENTION).unwrap();
    assert_eq!(
        std::fs::read_to_string(changed_path).unwrap(),
        "用户修改的内容"
    );
    assert_eq!(Store::load(&root).unwrap().records.len(), 1);
}

#[cfg(unix)]
#[test]
fn substituted_links_and_directories_are_preserved() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("shares");
    let shared = prepare(&root, &plugin(), time()).unwrap();
    let path = shared.path.clone();
    drop(shared);
    let victim = temp.path().join("victim.txt");
    std::fs::write(&victim, "不要删除").unwrap();
    std::fs::remove_file(&path).unwrap();
    std::os::unix::fs::symlink(&victim, &path).unwrap();
    cleanup(&root, time() + RETENTION).unwrap();
    assert!(std::fs::symlink_metadata(&path).unwrap().is_symlink());
    assert_eq!(std::fs::read_to_string(victim).unwrap(), "不要删除");

    let another = prepare(&root, &plugin(), time()).unwrap();
    let old_path = another.path.clone();
    drop(another);
    let parent = old_path.parent().unwrap();
    let moved = temp.path().join("moved-share");
    std::fs::rename(parent, &moved).unwrap();
    std::fs::create_dir(parent).unwrap();
    std::fs::write(&old_path, "替换目录中的用户文件").unwrap();
    cleanup(&root, time() + RETENTION).unwrap();
    assert_eq!(
        std::fs::read_to_string(old_path).unwrap(),
        "替换目录中的用户文件"
    );
}

#[test]
fn future_records_and_invalid_manifests_do_not_delete_files() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("shares");
    let shared = prepare(&root, &plugin(), time() + RETENTION).unwrap();
    let path = shared.path.clone();
    drop(shared);
    cleanup(&root, time()).unwrap();
    assert!(path.exists());
    std::fs::write(
        root.join("shares.json"),
        r#"[{"directory":"../user-data"}]"#,
    )
    .unwrap();
    assert!(cleanup(&root, time() + RETENTION * 2).is_err());
    assert!(path.exists());
}

#[test]
fn long_unicode_names_fit_both_windows_and_unix_components() {
    let suggested = format!("{}.nppscript", "中文🐈‍⬛".repeat(150));
    let name = temporary_name(&suggested, "12345678-1234-1234-1234-123456789012");
    assert!(name.len() <= 255);
    assert!(name.encode_utf16().count() <= 255);
    assert!(name.ends_with("-12345678.nppscript"));
    assert!(name.starts_with("中文"));
}
