use super::*;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{atomic::Ordering, Arc},
};

struct Fixture {
    _temporary: tempfile::TempDir,
    scope: SearchScope,
    node: Node,
    original: Vec<u8>,
}

impl Fixture {
    fn new(original: &[u8]) -> Self {
        Self::named(Path::new("nested/document.txt"), original)
    }

    fn named(relative: &Path, original: &[u8]) -> Self {
        let temporary = tempfile::tempdir().unwrap();
        let root_path = temporary.path().join("workspace");
        fs::create_dir(&root_path).unwrap();
        fs::create_dir_all(root_path.join(relative).parent().unwrap()).unwrap();
        fs::write(root_path.join(relative), original).unwrap();
        let (root_path, root, root_identity) = paths::selected_root(&root_path).unwrap();
        let node = paths::file_node(&root, relative).unwrap();
        let scope = SearchScope {
            workspace_id: "workspace".into(),
            directory_id: "root".into(),
            name: "workspace".into(),
            path: root_path.to_string_lossy().into(),
            relative_root: PathBuf::new(),
            root_path,
            root: Arc::new(root),
            root_identity,
            node: Node {
                relative: PathBuf::new(),
                chain: vec![],
                is_directory: true,
            },
        };
        Self {
            _temporary: temporary,
            scope,
            node,
            original: original.to_vec(),
        }
    }

    fn target(&self) -> PathBuf {
        self.scope.root_path.join(&self.node.relative)
    }
    fn parent(&self) -> PathBuf {
        self.target().parent().unwrap().into()
    }
    fn expected(&self) -> String {
        sha(&self.original)
    }
    fn write(&self, bytes: &[u8]) -> Result<ReplaceWriteSuccess, ReplaceWriteError> {
        write_replacement(
            &self.scope,
            &self.node,
            &self.expected(),
            bytes,
            &AtomicBool::new(false),
            |_, _| Ok(()),
        )
    }
    fn assert_original(&self) {
        assert_eq!(fs::read(self.target()).unwrap(), self.original);
        assert_eq!(
            paths::file_node(&self.scope.root, &self.node.relative).unwrap(),
            self.node
        );
        assert_eq!(fs::read_dir(self.parent()).unwrap().count(), 1);
    }
}

fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

#[cfg(unix)]
#[test]
fn readonly_source_is_rejected_before_staging_or_intent() {
    use std::os::unix::fs::PermissionsExt;
    let fixture = Fixture::new(b"original");
    fs::set_permissions(fixture.target(), fs::Permissions::from_mode(0o444)).unwrap();
    let mut intended = false;
    let error = write_replacement(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        b"new",
        &AtomicBool::new(false),
        |_, _| {
            intended = true;
            Ok(())
        },
    )
    .unwrap_err();
    assert_eq!(before(error).code, "readOnly");
    assert!(!intended);
    fixture.assert_original();
}
fn before(error: ReplaceWriteError) -> FileError {
    match error {
        ReplaceWriteError::BeforeCommit(error) => error,
        error => panic!("expected before commit: {error:?}"),
    }
}
fn uncertain(error: ReplaceWriteError) -> FileError {
    match error {
        ReplaceWriteError::Uncertain(error) => error,
        error => panic!("expected uncertain: {error:?}"),
    }
}

#[test]
fn bom_original_is_replaced_by_exact_utf8_and_callback_describes_new_target() {
    let fixture = Fixture::new(b"\xef\xbb\xbfhello");
    let bytes = "替换正文\n".as_bytes();
    let mut intent = None;
    let success = write_replacement(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        bytes,
        &AtomicBool::new(false),
        |new_node, digest| {
            assert_eq!(fs::read(fixture.target()).unwrap(), fixture.original);
            assert_eq!(new_node.relative, fixture.node.relative);
            assert_eq!(
                new_node.chain.last().unwrap().0,
                fixture.node.chain.last().unwrap().0
            );
            assert_eq!(
                &new_node.chain[..new_node.chain.len() - 1],
                &fixture.node.chain[..fixture.node.chain.len() - 1]
            );
            assert_ne!(
                new_node.chain.last().unwrap().1,
                fixture.node.chain.last().unwrap().1
            );
            intent = Some((new_node.clone(), digest.to_owned()));
            Ok(())
        },
    )
    .unwrap();
    assert_eq!(fs::read(fixture.target()).unwrap(), bytes);
    assert_eq!(success.raw_sha256, sha(bytes));
    assert_eq!(
        success.node,
        paths::file_node(&fixture.scope.root, &fixture.node.relative).unwrap()
    );
    assert_eq!(intent.unwrap(), (success.node.clone(), success.raw_sha256));
    assert!(paths::file_stamp(&fixture.scope.root, &fixture.node).is_err());
    assert_eq!(fs::read_dir(fixture.parent()).unwrap().count(), 1);
}

#[test]
fn unchanged_bytes_still_commit_a_new_file_identity() {
    let fixture = Fixture::new(b"same bytes");
    let success = fixture.write(&fixture.original).unwrap();
    assert_eq!(fs::read(fixture.target()).unwrap(), fixture.original);
    assert_ne!(success.node, fixture.node);
    assert_eq!(success.raw_sha256, fixture.expected());
}

#[test]
fn empty_replacement_is_a_real_empty_file() {
    let fixture = Fixture::new(b"old");
    let success = fixture.write(b"").unwrap();
    assert!(fs::read(fixture.target()).unwrap().is_empty());
    assert_eq!(success.raw_sha256, sha(b""));
}

#[test]
fn output_above_search_limit_is_stream_verified() {
    let fixture = Fixture::new(b"small source");
    let bytes = vec![b'x'; 2 * 1024 * 1024 + 17];
    let success = fixture.write(&bytes).unwrap();
    assert_eq!(success.raw_sha256, sha(&bytes));
    assert_eq!(fs::read(fixture.target()).unwrap(), bytes);
}

#[test]
fn exactly_64_mib_is_allowed_and_larger_output_has_no_side_effect() {
    let fixture = Fixture::new(b"original");
    let mut bytes = vec![b'x'; MAX_FILE_BYTES as usize + 1];
    assert_eq!(
        before(fixture.write(&bytes).unwrap_err()).code,
        "workspaceReplaceOutputTooLarge"
    );
    fixture.assert_original();
    bytes.pop();
    let success = fixture.write(&bytes).unwrap();
    assert_eq!(success.raw_sha256, sha(&bytes));
    assert_eq!(
        fs::metadata(fixture.target()).unwrap().len(),
        MAX_FILE_BYTES
    );
}

#[test]
fn wrong_expected_raw_digest_never_creates_a_temporary() {
    let fixture = Fixture::new(b"\xef\xbb\xbforiginal");
    let error = write_replacement(
        &fixture.scope,
        &fixture.node,
        &sha(b"original"),
        b"new",
        &AtomicBool::new(false),
        |_, _| panic!("callback must not run"),
    )
    .unwrap_err();
    assert_eq!(before(error).code, "workspaceReplaceChanged");
    fixture.assert_original();
}

#[test]
fn callback_failure_preserves_original_and_cleans_owned_temporary() {
    let fixture = Fixture::new(b"old");
    let error = write_replacement(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        b"new",
        &AtomicBool::new(false),
        |_, _| Err(FileError::new("testIntent", "intent was not persisted")),
    )
    .unwrap_err();
    assert_eq!(before(error).code, "testIntent");
    fixture.assert_original();
}

#[test]
fn cancel_before_start_creates_nothing() {
    let fixture = Fixture::new(b"old");
    let error = write_replacement(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        b"new",
        &AtomicBool::new(true),
        |_, _| panic!("cancelled"),
    )
    .unwrap_err();
    assert_eq!(before(error).code, "workspaceSearchCancelled");
    fixture.assert_original();
}

#[test]
fn cancel_during_chunk_write_cleans_temporary_without_calling_intent() {
    let fixture = Fixture::new(b"old");
    let cancel = AtomicBool::new(false);
    let bytes = vec![b'x'; creation_paths::COPY_BUFFER_BYTES * 2];
    let error = write_with_hook(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        &bytes,
        &cancel,
        |_, _| panic!("cancelled"),
        |stage, _| {
            if stage == WriteStage::AfterWriteChunk {
                cancel.store(true, Ordering::Release);
            }
        },
    )
    .unwrap_err();
    assert_eq!(before(error).code, "workspaceSearchCancelled");
    fixture.assert_original();
}

#[test]
fn cancel_in_callback_does_not_commit_persisted_intent() {
    let fixture = Fixture::new(b"old");
    let cancel = AtomicBool::new(false);
    let error = write_replacement(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        b"new",
        &cancel,
        |_, _| {
            cancel.store(true, Ordering::Release);
            Ok(())
        },
    )
    .unwrap_err();
    assert_eq!(before(error).code, "workspaceSearchCancelled");
    fixture.assert_original();
}

#[test]
fn cancel_after_successful_rename_is_reported_as_committed_success() {
    let fixture = Fixture::new(b"old");
    let cancel = AtomicBool::new(false);
    let success = write_with_hook(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        b"new",
        &cancel,
        |_, _| Ok(()),
        |stage, _| {
            if stage == WriteStage::AfterRename {
                cancel.store(true, Ordering::Release);
            }
        },
    )
    .unwrap();
    assert!(cancel.load(Ordering::Acquire));
    assert_eq!(fs::read(fixture.target()).unwrap(), b"new");
    assert_eq!(success.raw_sha256, sha(b"new"));
}

#[test]
fn callback_changing_source_bytes_is_rejected_without_overwriting_them() {
    let fixture = Fixture::new(b"old");
    let error = write_replacement(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        b"new",
        &AtomicBool::new(false),
        |_, _| {
            fs::write(fixture.target(), b"external").unwrap();
            Ok(())
        },
    )
    .unwrap_err();
    before(error);
    assert_eq!(fs::read(fixture.target()).unwrap(), b"external");
    assert_eq!(fs::read_dir(fixture.parent()).unwrap().count(), 1);
}

#[test]
fn callback_replacing_source_with_same_bytes_and_new_inode_is_rejected() {
    let fixture = Fixture::new(b"old");
    let other = fixture.parent().join("other.txt");
    let error = write_replacement(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        b"new",
        &AtomicBool::new(false),
        |_, _| {
            fs::write(&other, &fixture.original).unwrap();
            fs::rename(&other, fixture.target()).unwrap();
            Ok(())
        },
    )
    .unwrap_err();
    before(error);
    assert_eq!(fs::read(fixture.target()).unwrap(), fixture.original);
    assert_ne!(
        paths::file_node(&fixture.scope.root, &fixture.node.relative).unwrap(),
        fixture.node
    );
    assert_eq!(fs::read_dir(fixture.parent()).unwrap().count(), 1);
}

#[cfg(unix)]
#[test]
fn callback_moving_parent_does_not_write_into_replacement_directory() {
    let fixture = Fixture::new(b"old");
    let moved = fixture.scope.root_path.join("moved");
    let error = write_replacement(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        b"new",
        &AtomicBool::new(false),
        |_, _| {
            fs::rename(fixture.parent(), &moved).unwrap();
            fs::create_dir(fixture.parent()).unwrap();
            fs::write(fixture.target(), b"foreign").unwrap();
            Ok(())
        },
    )
    .unwrap_err();
    before(error);
    assert_eq!(fs::read(fixture.target()).unwrap(), b"foreign");
    assert_eq!(
        fs::read(moved.join("document.txt")).unwrap(),
        fixture.original
    );
    assert_eq!(fs::read_dir(&moved).unwrap().count(), 1);
}

#[cfg(unix)]
#[test]
fn callback_replacing_target_with_link_is_rejected_without_following_it() {
    use std::os::unix::fs::symlink;
    let fixture = Fixture::new(b"old");
    let outside = fixture.scope.root_path.join("outside.txt");
    fs::write(&outside, b"outside").unwrap();
    let error = write_replacement(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        b"new",
        &AtomicBool::new(false),
        |_, _| {
            fs::remove_file(fixture.target()).unwrap();
            symlink(&outside, fixture.target()).unwrap();
            Ok(())
        },
    )
    .unwrap_err();
    assert_eq!(before(error).code, "workspaceLink");
    assert!(fs::symlink_metadata(fixture.target()).unwrap().is_symlink());
    assert_eq!(fs::read(&outside).unwrap(), b"outside");
}

#[cfg(unix)]
#[test]
fn callback_substituting_parent_link_cannot_write_outside_workspace() {
    use std::os::unix::fs::symlink;
    let fixture = Fixture::new(b"old");
    let moved = fixture.scope.root_path.join("moved");
    let outside = fixture._temporary.path().join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("document.txt"), b"outside").unwrap();
    let error = write_replacement(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        b"new",
        &AtomicBool::new(false),
        |_, _| {
            fs::rename(fixture.parent(), &moved).unwrap();
            symlink(&outside, fixture.parent()).unwrap();
            Ok(())
        },
    )
    .unwrap_err();
    assert_eq!(before(error).code, "workspaceLink");
    assert_eq!(fs::read(outside.join("document.txt")).unwrap(), b"outside");
    assert_eq!(
        fs::read(moved.join("document.txt")).unwrap(),
        fixture.original
    );
    assert_eq!(fs::read_dir(&moved).unwrap().count(), 1);
}

#[cfg(unix)]
#[test]
fn parent_moved_in_final_rename_window_is_uncertain() {
    let fixture = Fixture::new(b"old");
    let moved = fixture.scope.root_path.join("moved");
    let error = write_with_hook(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        b"new",
        &AtomicBool::new(false),
        |_, _| Ok(()),
        |stage, _| {
            if stage == WriteStage::BeforeRename {
                fs::rename(fixture.parent(), &moved).unwrap();
                fs::create_dir(fixture.parent()).unwrap();
                fs::write(fixture.target(), b"foreign").unwrap();
            }
        },
    )
    .unwrap_err();
    uncertain(error);
    assert_eq!(fs::read(moved.join("document.txt")).unwrap(), b"new");
    assert_eq!(fs::read(fixture.target()).unwrap(), b"foreign");
}

#[test]
fn hijacked_temporary_name_is_never_deleted() {
    let fixture = Fixture::new(b"old");
    let moved = fixture.parent().join("owned-moved.txt");
    let mut foreign = None;
    let error = write_with_hook(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        b"new",
        &AtomicBool::new(false),
        |_, _| panic!("hijacked temporary"),
        |stage, name| {
            if stage == WriteStage::AfterTempCreate {
                let temporary = fixture.parent().join(name);
                fs::rename(&temporary, &moved).unwrap();
                fs::write(&temporary, b"foreign temporary").unwrap();
                foreign = Some(temporary);
            }
        },
    )
    .unwrap_err();
    before(error);
    assert_eq!(fs::read(foreign.unwrap()).unwrap(), b"foreign temporary");
    assert!(moved.exists());
    assert_eq!(fs::read(fixture.target()).unwrap(), fixture.original);
}

#[test]
fn temporary_content_changed_after_intent_is_rejected() {
    let fixture = Fixture::new(b"old");
    let error = write_with_hook(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        b"new",
        &AtomicBool::new(false),
        |_, _| Ok(()),
        |stage, name| {
            if stage == WriteStage::AfterCallback {
                fs::write(fixture.parent().join(name), b"bad").unwrap();
            }
        },
    )
    .unwrap_err();
    before(error);
    fixture.assert_original();
}

#[test]
fn source_change_before_callback_prevents_callback() {
    let fixture = Fixture::new(b"old");
    let mut called = false;
    let error = write_with_hook(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        b"new",
        &AtomicBool::new(false),
        |_, _| {
            called = true;
            Ok(())
        },
        |stage, _| {
            if stage == WriteStage::AfterWriteChunk {
                fs::write(fixture.target(), b"external").unwrap();
            }
        },
    )
    .unwrap_err();
    before(error);
    assert!(!called);
    assert_eq!(fs::read(fixture.target()).unwrap(), b"external");
}

#[test]
fn same_length_modification_after_rename_is_uncertain_and_never_rolled_back() {
    let fixture = Fixture::new(b"old");
    let error = write_with_hook(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        b"new",
        &AtomicBool::new(false),
        |_, _| Ok(()),
        |stage, _| {
            if stage == WriteStage::AfterRename {
                fs::write(fixture.target(), b"bad").unwrap();
            }
        },
    )
    .unwrap_err();
    uncertain(error);
    assert_eq!(fs::read(fixture.target()).unwrap(), b"bad");
    assert_eq!(fs::read_dir(fixture.parent()).unwrap().count(), 1);
}

#[test]
fn new_inode_after_rename_is_uncertain_without_deleting_external_target() {
    let fixture = Fixture::new(b"old");
    let error = write_with_hook(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        b"new",
        &AtomicBool::new(false),
        |_, _| Ok(()),
        |stage, _| {
            if stage == WriteStage::AfterRename {
                let other = fixture.parent().join("external.txt");
                fs::write(&other, b"external").unwrap();
                fs::rename(&other, fixture.target()).unwrap();
            }
        },
    )
    .unwrap_err();
    uncertain(error);
    assert_eq!(fs::read(fixture.target()).unwrap(), b"external");
    assert_eq!(fs::read_dir(fixture.parent()).unwrap().count(), 1);
}

#[test]
fn change_after_first_post_read_is_uncertain() {
    let fixture = Fixture::new(b"old");
    let error = write_with_hook(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        b"new",
        &AtomicBool::new(false),
        |_, _| Ok(()),
        |stage, _| {
            if stage == WriteStage::AfterPostRead {
                fs::write(fixture.target(), b"bad").unwrap();
            }
        },
    )
    .unwrap_err();
    uncertain(error);
    assert_eq!(fs::read(fixture.target()).unwrap(), b"bad");
}

#[cfg(unix)]
#[test]
fn parent_moved_after_rename_is_uncertain_and_keeps_written_file() {
    let fixture = Fixture::new(b"old");
    let moved = fixture.scope.root_path.join("moved");
    let error = write_with_hook(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        b"new",
        &AtomicBool::new(false),
        |_, _| Ok(()),
        |stage, _| {
            if stage == WriteStage::AfterRename {
                fs::rename(fixture.parent(), &moved).unwrap();
                fs::create_dir(fixture.parent()).unwrap();
                fs::write(fixture.target(), b"foreign").unwrap();
            }
        },
    )
    .unwrap_err();
    uncertain(error);
    assert_eq!(fs::read(moved.join("document.txt")).unwrap(), b"new");
    assert_eq!(fs::read(fixture.target()).unwrap(), b"foreign");
}

#[cfg(unix)]
#[test]
fn root_moved_after_rename_is_uncertain() {
    let fixture = Fixture::new(b"old");
    let moved = fixture.scope.root_path.with_file_name("workspace-moved");
    let error = write_with_hook(
        &fixture.scope,
        &fixture.node,
        &fixture.expected(),
        b"new",
        &AtomicBool::new(false),
        |_, _| Ok(()),
        |stage, _| {
            if stage == WriteStage::AfterRename {
                fs::rename(&fixture.scope.root_path, &moved).unwrap();
            }
        },
    )
    .unwrap_err();
    uncertain(error);
    assert_eq!(
        fs::read(moved.join(&fixture.node.relative)).unwrap(),
        b"new"
    );
}

#[cfg(unix)]
#[test]
fn ordinary_permissions_are_preserved_and_special_bits_removed() {
    use std::os::unix::fs::PermissionsExt;
    for mode in [0o640, 0o6750] {
        let fixture = Fixture::new(b"old");
        fs::set_permissions(fixture.target(), fs::Permissions::from_mode(mode)).unwrap();
        fixture.write(b"new").unwrap();
        assert_eq!(
            fs::metadata(fixture.target()).unwrap().permissions().mode() & 0o7777,
            mode & 0o777
        );
    }
}

#[cfg(target_os = "linux")]
#[test]
fn original_native_non_utf8_name_is_preserved() {
    use std::os::unix::ffi::{OsStrExt, OsStringExt};
    let basename = OsString::from_vec(b"document\xff.txt".to_vec());
    let relative = Path::new("nested").join(&basename);
    let fixture = Fixture::named(&relative, b"old");
    let success = fixture.write(b"new").unwrap();
    assert_eq!(
        success.node.relative.file_name().unwrap().as_bytes(),
        basename.as_bytes()
    );
    assert_eq!(
        success.node.chain.last().unwrap().0.as_bytes(),
        basename.as_bytes()
    );
    assert_eq!(fs::read(fixture.target()).unwrap(), b"new");
}

#[cfg(unix)]
#[test]
fn hardlink_sibling_remains_on_original_inode() {
    let fixture = Fixture::new(b"old");
    let sibling = fixture.parent().join("sibling.txt");
    fs::hard_link(fixture.target(), &sibling).unwrap();
    fixture.write(b"new").unwrap();
    assert_eq!(fs::read(&sibling).unwrap(), b"old");
    assert_eq!(fs::read(fixture.target()).unwrap(), b"new");
}

#[test]
fn node_outside_selected_scope_cannot_commit() {
    let fixture = Fixture::new(b"old");
    fs::create_dir(fixture.scope.root_path.join("other")).unwrap();
    let mut scope = fixture.scope.clone();
    scope.relative_root = "other".into();
    scope.node = paths::resolve_node(&scope.root, &scope.relative_root).unwrap();
    let error = write_replacement(
        &scope,
        &fixture.node,
        &fixture.expected(),
        b"new",
        &AtomicBool::new(false),
        |_, _| panic!("outside scope"),
    )
    .unwrap_err();
    before(error);
    fixture.assert_original();
}

#[test]
fn platform_rejects_non_basename_arguments() {
    let fixture = Fixture::new(b"old");
    let (last, ancestors) = fixture.node.chain.split_last().unwrap();
    let parent_node = Node {
        relative: fixture.node.relative.parent().unwrap().into(),
        chain: ancestors.to_vec(),
        is_directory: true,
    };
    let parent = paths::open_directory(&fixture.scope.root, &parent_node).unwrap();
    let source = parent.open(&last.0).unwrap();
    for name in [
        "",
        ".",
        "..",
        "../outside",
        "nested/name",
        "name/",
        "name/.",
    ] {
        assert_eq!(
            replace_write_platform::replace_existing(&parent, &source, OsStr::new(name), &last.0)
                .unwrap_err()
                .kind(),
            std::io::ErrorKind::InvalidInput
        );
        assert_eq!(
            replace_write_platform::replace_existing(&parent, &source, &last.0, OsStr::new(name))
                .unwrap_err()
                .kind(),
            std::io::ErrorKind::InvalidInput
        );
    }
    fixture.assert_original();
}
