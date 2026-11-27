// Source: fixed main de52d696 WorkspaceFileIO.swift; byte snapshots additionally
// protect the native replacement plan from encoding aliases and read races.
use super::{
    paths, read_search_file, read_with_hook, Node, ReadStage, SearchScope, MAX_SEARCH_BYTES,
};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, SystemTime},
};

fn scope(path: &Path) -> SearchScope {
    let (root_path, root, identity) = paths::selected_root(path).unwrap();
    SearchScope {
        workspace_id: "digest-workspace".into(),
        directory_id: "digest-directory".into(),
        name: "digest-scope".into(),
        path: root_path.to_string_lossy().into_owned(),
        relative_root: PathBuf::new(),
        root_path,
        root: Arc::new(root),
        root_identity: identity,
        node: Node {
            relative: PathBuf::new(),
            chain: vec![],
            is_directory: true,
        },
    }
}

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

#[test]
fn digest_distinguishes_equal_text_with_different_original_encodings_and_boms() {
    let folder = tempfile::tempdir().unwrap();
    let scope = scope(folder.path());
    // Independent, fixed SHA-256 vectors for the actual on-disk bytes.
    let cases: [(&str, &[u8], &str); 4] = [
        (
            "plain.txt",
            b"abc",
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
        ),
        (
            "utf8-bom.txt",
            b"\xef\xbb\xbfabc",
            "1c28dc3f1f804a1ad9c9b4b4cf5e2658d16ad4ed08e3020d04a8d2865018947c",
        ),
        (
            "utf16le.txt",
            b"\xff\xfea\0b\0c\0",
            "aec4cd5ed4c05ed5cf9dea5a8b30f5e655ad87b937b36e3c059840ce3cf3642f",
        ),
        (
            "utf16be.txt",
            b"\xfe\xff\0a\0b\0c",
            "2565ae43a9e12333ff5a9b4d38afa39990f3fb63530ef0f616fc542471920405",
        ),
    ];
    let mut digests = HashSet::new();
    for (name, bytes, expected) in cases {
        fs::write(folder.path().join(name), bytes).unwrap();
        let node = paths::file_node(&scope.root, Path::new(name)).unwrap();
        let snapshot = read_search_file(&scope, &node, &AtomicBool::new(false)).unwrap();
        assert_eq!(snapshot.text, "abc");
        assert_eq!(snapshot.size_bytes, bytes.len() as u64);
        assert_eq!(snapshot.raw_sha256, expected);
        digests.insert(snapshot.raw_sha256);
    }
    assert_eq!(digests.len(), 4);
}

#[test]
fn digest_hashes_utf16_surrogate_pairs_and_line_endings_before_decoding() {
    let folder = tempfile::tempdir().unwrap();
    let scope = scope(folder.path());
    let text = "汉字😀\r\nnext";
    for little_endian in [true, false] {
        let mut bytes = if little_endian {
            vec![0xff, 0xfe]
        } else {
            vec![0xfe, 0xff]
        };
        for unit in text.encode_utf16() {
            bytes.extend_from_slice(&if little_endian {
                unit.to_le_bytes()
            } else {
                unit.to_be_bytes()
            });
        }
        fs::write(folder.path().join("unicode.txt"), &bytes).unwrap();
        let node = paths::file_node(&scope.root, Path::new("unicode.txt")).unwrap();
        let snapshot = read_search_file(&scope, &node, &AtomicBool::new(false)).unwrap();
        assert_eq!(snapshot.text, text);
        assert_eq!(snapshot.size_bytes, bytes.len() as u64);
        assert_eq!(snapshot.raw_sha256, digest(&bytes));
        assert_ne!(snapshot.raw_sha256, digest(text.as_bytes()));
    }
}

#[test]
fn digest_snapshot_accepts_one_million_bytes_and_rejects_one_more() {
    let folder = tempfile::tempdir().unwrap();
    let scope = scope(folder.path());
    let mut bytes = vec![b'x'; MAX_SEARCH_BYTES as usize];
    fs::write(folder.path().join("boundary.txt"), &bytes).unwrap();
    let node = paths::file_node(&scope.root, Path::new("boundary.txt")).unwrap();
    let snapshot = read_search_file(&scope, &node, &AtomicBool::new(false)).unwrap();
    assert_eq!(snapshot.size_bytes, MAX_SEARCH_BYTES);
    assert_eq!(snapshot.text.len(), MAX_SEARCH_BYTES as usize);
    assert_eq!(snapshot.raw_sha256, digest(&bytes));
    bytes.push(b'x');
    fs::write(folder.path().join("boundary.txt"), bytes).unwrap();
    let node = paths::file_node(&scope.root, Path::new("boundary.txt")).unwrap();
    assert_eq!(
        read_search_file(&scope, &node, &AtomicBool::new(false))
            .unwrap_err()
            .code,
        "tooLarge"
    );
}

#[test]
fn cancelled_reads_never_return_a_digest_snapshot() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("cancel.txt"), "abc").unwrap();
    let scope = scope(folder.path());
    let node = paths::file_node(&scope.root, Path::new("cancel.txt")).unwrap();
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
        assert_eq!(
            read_with_hook(&scope, &node, &cancel, |current| {
                if current == stage {
                    cancel.store(true, Ordering::Release);
                }
            })
            .unwrap_err()
            .code,
            "workspaceSearchCancelled"
        );
    }
}

#[test]
fn replaced_node_before_open_does_not_return_a_digest_snapshot() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("replaced.txt");
    fs::write(&path, "abc").unwrap();
    let scope = scope(folder.path());
    let node = paths::file_node(&scope.root, Path::new("replaced.txt")).unwrap();
    let result = read_with_hook(&scope, &node, &AtomicBool::new(false), |stage| {
        if stage == ReadStage::BeforeOpen {
            fs::rename(&path, folder.path().join("old.txt")).unwrap();
            fs::write(&path, "abc").unwrap();
        }
    });
    assert_eq!(result.unwrap_err().code, "workspaceChanged");
}

#[test]
fn same_length_content_edit_before_verification_does_not_return_a_digest_snapshot() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("edited.txt");
    fs::write(&path, "aaaa").unwrap();
    let scope = scope(folder.path());
    let node = paths::file_node(&scope.root, Path::new("edited.txt")).unwrap();
    let result = read_with_hook(&scope, &node, &AtomicBool::new(false), |stage| {
        if stage == ReadStage::BeforeVerify {
            fs::write(&path, "bbbb").unwrap();
            // Avoid depending on the filesystem's timestamp resolution.
            fs::OpenOptions::new()
                .write(true)
                .open(&path)
                .unwrap()
                .set_times(
                    fs::FileTimes::new()
                        .set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(946_684_800)),
                )
                .unwrap();
        }
    });
    assert_eq!(result.unwrap_err().code, "workspaceChanged");
}

#[cfg(unix)]
#[test]
fn replaced_parent_after_read_does_not_return_a_digest_snapshot() {
    let folder = tempfile::tempdir().unwrap();
    let parent = folder.path().join("parent");
    fs::create_dir(&parent).unwrap();
    fs::write(parent.join("file.txt"), "abc").unwrap();
    let scope = scope(folder.path());
    let node = paths::file_node(&scope.root, Path::new("parent/file.txt")).unwrap();
    let result = read_with_hook(&scope, &node, &AtomicBool::new(false), |stage| {
        if stage == ReadStage::BeforeVerify {
            fs::rename(&parent, folder.path().join("old-parent")).unwrap();
            fs::create_dir(&parent).unwrap();
            fs::write(parent.join("file.txt"), "abc").unwrap();
        }
    });
    assert_eq!(result.unwrap_err().code, "workspaceChanged");
}
