// Source: fixed main de52d696, WorkspaceFolderSearchTests.swift and
// WorkspaceDirectoryScannerRegressionTests.swift; extra tests protect handles
// and the bounded reader against replacements while a search is running.
use super::{
    paths::{self, Node},
    search_filter::{glob_regex, SearchFilter},
    search_read::{read_search_file, read_search_file_with_hook, ReadStage, MAX_SEARCH_BYTES},
    search_scan::{ScanOptions, ScanStep, SearchScanner},
    search_scope::SearchScope,
};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};

fn scope(path: &Path, relative: &Path) -> SearchScope {
    let (root_path, root, identity) = paths::selected_root(path).unwrap();
    let node = if relative.as_os_str().is_empty() {
        Node {
            relative: PathBuf::new(),
            chain: vec![],
            is_directory: true,
        }
    } else {
        paths::resolve_node(&root, relative).unwrap()
    };
    SearchScope {
        workspace_id: "workspace".into(),
        directory_id: "directory".into(),
        name: "scope".into(),
        path: root_path.join(relative).to_string_lossy().into_owned(),
        relative_root: relative.into(),
        root_path,
        root: Arc::new(root),
        root_identity: identity,
        node,
    }
}

fn filter(extensions: &[&str], glob: &str, keywords: &str) -> SearchFilter {
    SearchFilter::new(
        &extensions
            .iter()
            .map(|item| (*item).to_owned())
            .collect::<Vec<_>>(),
        glob,
        keywords,
    )
    .unwrap()
}

fn collect(scanner: &mut SearchScanner) -> (Vec<PathBuf>, Vec<(PathBuf, &'static str)>) {
    let mut files = vec![];
    let mut skipped = vec![];
    let cancel = AtomicBool::new(false);
    loop {
        match scanner.next(&cancel) {
            ScanStep::File(node) => files.push(node.relative),
            ScanStep::Skipped(item) => {
                assert_eq!((item.size_bytes, item.limit_bytes), (0, 0));
                skipped.push((item.path, item.error.code));
            }
            ScanStep::Finished => break,
            ScanStep::Cancelled => panic!("unexpected cancellation"),
        }
    }
    files.sort();
    (files, skipped)
}

fn write(root: &Path, relative: &str, text: impl AsRef<[u8]>) {
    let path = root.join(relative);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

#[test]
fn search_scan_hidden_file_does_not_prune_next_directory_and_env_is_allowed() {
    let folder = tempfile::tempdir().unwrap();
    for path in [
        ".hidden",
        ".env",
        ".ENV.upper",
        "ordinary",
        "sub/inside",
        ".hidden_dir/inside",
        "node_modules/inside",
        "dist/inside",
    ] {
        write(folder.path(), path, "text");
    }
    let scope = scope(folder.path(), Path::new(""));
    let mut scanner =
        SearchScanner::new(scope.clone(), ScanOptions::default(), filter(&[], "", "")).unwrap();
    assert_eq!(
        collect(&mut scanner).0,
        [".env", "ordinary", "sub/inside"].map(PathBuf::from)
    );
    assert!(matches!(
        scanner.next(&AtomicBool::new(false)),
        ScanStep::Finished
    ));
    let options = ScanOptions {
        include_hidden_files: true,
        ..Default::default()
    };
    let mut scanner =
        SearchScanner::new(scope.clone(), options.clone(), filter(&[], "", "")).unwrap();
    assert_eq!(
        collect(&mut scanner).0,
        [
            ".ENV.upper",
            ".env",
            ".hidden",
            ".hidden_dir/inside",
            "ordinary",
            "sub/inside"
        ]
        .map(PathBuf::from)
    );
    let options = ScanOptions {
        excluded_directories: Default::default(),
        ..options
    };
    let mut scanner = SearchScanner::new(scope, options, filter(&[], "", "")).unwrap();
    assert_eq!(collect(&mut scanner).0.len(), 8);
}

#[test]
fn search_scan_scope_is_independent_of_tree_and_glob_is_relative_to_selected_directory() {
    let folder = tempfile::tempdir().unwrap();
    for path in [
        "outside.txt",
        "chosen/root.txt",
        "chosen/deep/a.txt",
        "chosen/deep/b.md",
        "sibling/a.txt",
    ] {
        write(folder.path(), path, "text");
    }
    let scope = scope(folder.path(), Path::new("chosen"));
    let mut scanner = SearchScanner::new(
        scope,
        ScanOptions::default(),
        filter(&["txt"], "deep/*.txt", ""),
    )
    .unwrap();
    assert_eq!(
        collect(&mut scanner).0,
        [PathBuf::from("chosen/deep/a.txt")]
    );
}

#[test]
fn search_scan_extensions_glob_and_alternative_filename_keywords_all_apply() {
    let folder = tempfile::tempdir().unwrap();
    for path in [
        "target.swift",
        "other.swift",
        "target.txt",
        "target.SWIFT",
        "nested/target.swift",
        "nested/café.swift",
    ] {
        write(folder.path(), path, "text");
    }
    let scope = scope(folder.path(), Path::new(""));
    let mut scanner = SearchScanner::new(
        scope,
        ScanOptions::default(),
        filter(&["SWIFT"], "**/*.swift", " TARGET ;； cafe "),
    )
    .unwrap();
    assert_eq!(
        collect(&mut scanner).0,
        ["nested/café.swift", "nested/target.swift", "target.swift"].map(PathBuf::from)
    );
}

#[test]
fn search_scan_does_not_stop_after_five_thousand_files_or_fourteen_directories() {
    let folder = tempfile::tempdir().unwrap();
    for index in 0..5105 {
        write(folder.path(), &format!("file{index}.txt"), "");
    }
    let relative = format!("{}/last.txt", vec!["deep"; 40].join("/"));
    write(folder.path(), &relative, "deep");
    let mut scanner = SearchScanner::new(
        scope(folder.path(), Path::new("")),
        ScanOptions::default(),
        filter(&[], "", ""),
    )
    .unwrap();
    let (files, errors) = collect(&mut scanner);
    assert!(errors.is_empty());
    assert_eq!(files.len(), 5106);
    assert!(files.contains(&PathBuf::from(relative)));
}

#[test]
fn search_scan_cancellation_is_permanent_and_keeps_next_run_independent() {
    let folder = tempfile::tempdir().unwrap();
    write(folder.path(), "a.txt", "text");
    write(folder.path(), "b.txt", "text");
    let scope = scope(folder.path(), Path::new(""));
    let mut scanner =
        SearchScanner::new(scope.clone(), ScanOptions::default(), filter(&[], "", "")).unwrap();
    let cancel = AtomicBool::new(false);
    assert!(matches!(scanner.next(&cancel), ScanStep::File(_)));
    cancel.store(true, Ordering::Release);
    assert!(matches!(scanner.next(&cancel), ScanStep::Cancelled));
    cancel.store(false, Ordering::Release);
    assert!(matches!(scanner.next(&cancel), ScanStep::Cancelled));
    let mut fresh = SearchScanner::new(scope, ScanOptions::default(), filter(&[], "", "")).unwrap();
    assert_eq!(collect(&mut fresh).0.len(), 2);
}

#[test]
fn search_filter_preserves_glob_classes_escaped_literals_and_filename_fold() {
    let cancel = AtomicBool::new(false);
    for (pattern, name, expected) in [
        ("file[0-9]?.txt", "file12.txt", true),
        ("file[!0-9].txt", "filea.txt", true),
        ("file[^0-9].txt", "file1.txt", false),
        ("file[]].txt", "file].txt", true),
        ("file[\\].txt", "file\\.txt", true),
        ("a+b.txt", "a+b.txt", true),
        ("a+b.txt", "ab.txt", false),
        ("*.swift", "B.SWIFT", false),
        ("**/*.txt", "root.txt", true),
        ("a", "a\n", true),
        ("a", "x\na", false),
        ("?*.txt", "😀.txt", true),
    ] {
        assert_eq!(
            filter(&[], pattern, "")
                .matches(Path::new(name), name, &cancel)
                .unwrap(),
            expected,
            "{pattern}: {name}"
        );
    }
    for pattern in ["[", "[]", "[!", "[a", "[z-a]"] {
        assert!(SearchFilter::new(&[], pattern, "").is_err(), "{pattern}");
    }
    assert!(glob_regex("[").is_none());
    for (keyword, name, expected) in [
        ("cafe", "CAFÉ.txt", true),
        ("cafe", "cafe\u{301}.txt", true),
        ("STRASSE", "Straße.txt", true),
        ("a", "a\u{20dd}.txt", true),
        ("o", "ø.txt", false),
        ("x y", "x-y.txt", false),
        ("x\ny", "x-y.txt", false),
        ("a;b", "B.txt", true),
    ] {
        assert_eq!(
            filter(&[], "", keyword)
                .matches(Path::new(name), name, &cancel)
                .unwrap(),
            expected,
            "{keyword}: {name}"
        );
    }
    assert_eq!(
        filter(&[], "", "cafe")
            .matches(Path::new("cafe.txt"), "cafe.txt", &AtomicBool::new(true))
            .unwrap_err()
            .code,
        "workspaceSearchCancelled"
    );
}

#[test]
fn search_read_exact_decimal_limit_bom_utf16_and_crlf_remain_intact() {
    let folder = tempfile::tempdir().unwrap();
    write(
        folder.path(),
        "exact.txt",
        vec![b'a'; MAX_SEARCH_BYTES as usize],
    );
    write(
        folder.path(),
        "large.txt",
        vec![b'a'; MAX_SEARCH_BYTES as usize + 1],
    );
    write(
        folder.path(),
        "bom.txt",
        b"\xef\xbb\xbffirst\r\nsecond\rthird\n",
    );
    let mut utf16 = vec![0xff, 0xfe];
    for unit in "汉字😀\r\nnext".encode_utf16() {
        utf16.extend_from_slice(&unit.to_le_bytes());
    }
    write(folder.path(), "utf16.txt", utf16.clone());
    let scope = scope(folder.path(), Path::new(""));
    let read = |name| {
        read_search_file(
            &scope,
            &paths::file_node(&scope.root, Path::new(name)).unwrap(),
            &AtomicBool::new(false),
        )
    };
    assert_eq!(read("exact.txt").unwrap().size_bytes, MAX_SEARCH_BYTES);
    assert_eq!(read("large.txt").unwrap_err().code, "tooLarge");
    assert_eq!(read("bom.txt").unwrap().text, "first\r\nsecond\rthird\n");
    let result = read("utf16.txt").unwrap();
    assert_eq!(result.text, "汉字😀\r\nnext");
    assert_eq!(result.size_bytes, utf16.len() as u64);
}

#[test]
fn search_read_shared_codec_rejects_binary_extensions_and_nul_but_allows_svg() {
    let folder = tempfile::tempdir().unwrap();
    write(folder.path(), "image.PNG", "otherwise valid text");
    write(folder.path(), "nul.txt", b"before\0after");
    write(folder.path(), "icon.svg", "<svg/>");
    write(folder.path(), "latin.txt", [b'c', b'a', b'f', 0xe9]);
    let scope = scope(folder.path(), Path::new(""));
    let read = |name| {
        read_search_file(
            &scope,
            &paths::file_node(&scope.root, Path::new(name)).unwrap(),
            &AtomicBool::new(false),
        )
    };
    assert_eq!(read("image.PNG").unwrap_err().code, "binary");
    assert_eq!(read("nul.txt").unwrap_err().code, "binary");
    assert_eq!(read("icon.svg").unwrap().text, "<svg/>");
    assert_eq!(read("latin.txt").unwrap().text, "café");
}

#[test]
fn search_read_rejects_nodes_outside_selected_scope_and_stale_file_identity() {
    let folder = tempfile::tempdir().unwrap();
    write(folder.path(), "chosen/file.txt", "old");
    write(folder.path(), "outside.txt", "outside");
    let scope = scope(folder.path(), Path::new("chosen"));
    let outside = paths::file_node(&scope.root, Path::new("outside.txt")).unwrap();
    assert_eq!(
        read_search_file(&scope, &outside, &AtomicBool::new(false))
            .unwrap_err()
            .code,
        "workspaceChanged"
    );
    let node = paths::file_node(&scope.root, Path::new("chosen/file.txt")).unwrap();
    fs::rename(
        folder.path().join("chosen/file.txt"),
        folder.path().join("chosen/old.txt"),
    )
    .unwrap();
    write(folder.path(), "chosen/file.txt", "new");
    assert_eq!(
        read_search_file(&scope, &node, &AtomicBool::new(false))
            .unwrap_err()
            .code,
        "workspaceChanged"
    );
}

#[test]
fn search_read_cancels_at_each_read_stage_without_partial_text() {
    let folder = tempfile::tempdir().unwrap();
    write(folder.path(), "file.txt", vec![b'a'; 40_000]);
    let scope = scope(folder.path(), Path::new(""));
    let node = paths::file_node(&scope.root, Path::new("file.txt")).unwrap();
    assert_eq!(
        read_search_file(&scope, &node, &AtomicBool::new(true))
            .unwrap_err()
            .code,
        "workspaceSearchCancelled"
    );
    for stage in [
        ReadStage::BeforeOpen,
        ReadStage::AfterOpen,
        ReadStage::AfterChunk,
        ReadStage::BeforeVerify,
    ] {
        let cancel = AtomicBool::new(false);
        let result = read_search_file_with_hook(&scope, &node, &cancel, |current| {
            if stage == current {
                cancel.store(true, Ordering::Release);
            }
        });
        assert_eq!(
            result.unwrap_err().code,
            "workspaceSearchCancelled",
            "{stage:?}"
        );
    }
}

#[test]
fn search_read_detects_file_growth_content_change_and_parent_replacement() {
    let folder = tempfile::tempdir().unwrap();
    write(folder.path(), "parent/file.txt", vec![b'a'; 40_000]);
    let scope = scope(folder.path(), Path::new(""));
    let node = paths::file_node(&scope.root, Path::new("parent/file.txt")).unwrap();
    let mut changed = false;
    let result = read_search_file_with_hook(&scope, &node, &AtomicBool::new(false), |stage| {
        if stage == ReadStage::AfterChunk && !changed {
            fs::OpenOptions::new()
                .write(true)
                .open(folder.path().join("parent/file.txt"))
                .unwrap()
                .set_len(MAX_SEARCH_BYTES + 10)
                .unwrap();
            changed = true;
        }
    });
    assert_eq!(result.unwrap_err().code, "tooLarge");
    write(folder.path(), "parent/file.txt", "old");
    let result = read_search_file_with_hook(&scope, &node, &AtomicBool::new(false), |stage| {
        if stage == ReadStage::BeforeVerify {
            write(folder.path(), "parent/file.txt", "new");
        }
    });
    assert_eq!(result.unwrap_err().code, "workspaceChanged");
    let result = read_search_file_with_hook(&scope, &node, &AtomicBool::new(false), |stage| {
        if stage == ReadStage::BeforeVerify {
            fs::rename(
                folder.path().join("parent"),
                folder.path().join("old-parent"),
            )
            .unwrap();
            write(folder.path(), "parent/file.txt", "new");
        }
    });
    assert_eq!(result.unwrap_err().code, "workspaceChanged");
}

#[cfg(unix)]
#[test]
fn search_scan_links_are_reported_and_never_followed() {
    use std::os::unix::fs::symlink;
    let folder = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    write(folder.path(), "safe.txt", "safe");
    write(outside.path(), "secret.txt", "secret");
    symlink(outside.path(), folder.path().join("outside-dir")).unwrap();
    symlink(
        outside.path().join("secret.txt"),
        folder.path().join("outside-file"),
    )
    .unwrap();
    symlink(folder.path(), folder.path().join("loop")).unwrap();
    let mut scanner = SearchScanner::new(
        scope(folder.path(), Path::new("")),
        ScanOptions::default(),
        filter(&[], "", ""),
    )
    .unwrap();
    let (files, skipped) = collect(&mut scanner);
    assert_eq!(files, [PathBuf::from("safe.txt")]);
    assert_eq!(skipped.len(), 3);
    assert!(skipped.iter().all(|(_, code)| *code == "workspaceLink"));
}

#[cfg(unix)]
#[test]
fn search_read_link_and_fifo_replacements_do_not_escape_or_block() {
    use std::{
        ffi::CString,
        os::unix::{ffi::OsStrExt, fs::symlink},
    };
    for replace_with_fifo in [false, true] {
        let folder = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        write(folder.path(), "file.txt", "original");
        write(outside.path(), "secret.txt", "secret");
        let scope = scope(folder.path(), Path::new(""));
        let node = paths::file_node(&scope.root, Path::new("file.txt")).unwrap();
        let result = read_search_file_with_hook(&scope, &node, &AtomicBool::new(false), |stage| {
            if stage == ReadStage::BeforeOpen {
                let path = folder.path().join("file.txt");
                fs::remove_file(&path).unwrap();
                if replace_with_fifo {
                    let native = CString::new(path.as_os_str().as_bytes()).unwrap();
                    assert_eq!(unsafe { libc::mkfifo(native.as_ptr(), 0o600) }, 0);
                } else {
                    symlink(outside.path().join("secret.txt"), path).unwrap();
                }
            }
        });
        assert!(result.is_err());
        assert_eq!(
            fs::read(outside.path().join("secret.txt")).unwrap(),
            b"secret"
        );
    }
}

#[cfg(unix)]
#[test]
fn search_scan_and_reader_reject_replaced_root_and_selected_directory() {
    let parent = tempfile::tempdir().unwrap();
    let root = parent.path().join("root");
    write(&root, "chosen/file.txt", "original");
    let scope = scope(&root, Path::new("chosen"));
    let node = paths::file_node(&scope.root, Path::new("chosen/file.txt")).unwrap();
    let mut scanner =
        SearchScanner::new(scope.clone(), ScanOptions::default(), filter(&[], "", "")).unwrap();
    fs::rename(root.join("chosen"), root.join("old-chosen")).unwrap();
    write(&root, "chosen/file.txt", "replacement");
    assert!(matches!(
        scanner.next(&AtomicBool::new(false)),
        ScanStep::Skipped(_)
    ));
    assert!(matches!(
        scanner.next(&AtomicBool::new(false)),
        ScanStep::Finished
    ));
    assert_eq!(
        read_search_file(&scope, &node, &AtomicBool::new(false))
            .unwrap_err()
            .code,
        "workspaceChanged"
    );
    fs::rename(&root, parent.path().join("old-root")).unwrap();
    write(&root, "chosen/file.txt", "new-root");
    assert_eq!(
        read_search_file(&scope, &node, &AtomicBool::new(false))
            .unwrap_err()
            .code,
        "workspaceChanged"
    );
}

#[cfg(unix)]
#[test]
fn search_scan_reports_unreadable_child_and_reader_reports_unreadable_file() {
    use std::os::unix::fs::PermissionsExt;
    if unsafe { libc::geteuid() } == 0 {
        return;
    }
    let folder = tempfile::tempdir().unwrap();
    write(folder.path(), "locked/inside.txt", "text");
    write(folder.path(), "file.txt", "text");
    let scope = scope(folder.path(), Path::new(""));
    let node = paths::file_node(&scope.root, Path::new("file.txt")).unwrap();
    fs::set_permissions(
        folder.path().join("locked"),
        fs::Permissions::from_mode(0o0),
    )
    .unwrap();
    fs::set_permissions(
        folder.path().join("file.txt"),
        fs::Permissions::from_mode(0o0),
    )
    .unwrap();
    let mut scanner =
        SearchScanner::new(scope.clone(), ScanOptions::default(), filter(&[], "", "")).unwrap();
    let (_, skipped) = collect(&mut scanner);
    let read = read_search_file(&scope, &node, &AtomicBool::new(false));
    fs::set_permissions(
        folder.path().join("locked"),
        fs::Permissions::from_mode(0o700),
    )
    .unwrap();
    fs::set_permissions(
        folder.path().join("file.txt"),
        fs::Permissions::from_mode(0o600),
    )
    .unwrap();
    assert!(skipped.contains(&(PathBuf::from("locked"), "io")));
    assert_eq!(read.unwrap_err().code, "io");
}
