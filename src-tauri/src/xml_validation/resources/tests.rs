use super::*;
use std::{
    io::Read,
    path::{Path, PathBuf},
};

fn root() -> (tempfile::TempDir, PathBuf) {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().canonicalize().unwrap();
    (temp, path)
}
fn uri(path: &Path) -> String {
    Url::from_file_path(path).unwrap().into()
}
fn read(access: &ResourceAccess, url: &str) -> Result<Vec<u8>, ResourceFailure> {
    let mut loaded = access.open_resource(url)?;
    let mut output = Vec::new();
    loaded
        .reader
        .read_to_end(&mut output)
        .map_err(|_| failure(url, "read_failed"))?;
    Ok(output)
}
fn code(access: &ResourceAccess, url: &str) -> String {
    match access.open_resource(url) {
        Err(error) => error.code,
        Ok(_) => panic!("resource unexpectedly opened"),
    }
}

#[test]
fn selected_rule_uses_its_own_uri_but_does_not_authorize_siblings_or_network() {
    let (_temp, path) = root();
    let rule = path.join("main.xsd");
    std::fs::write(&rule, b"<schema/>").unwrap();
    let sibling = path.join("other.xsd");
    std::fs::write(&sibling, b"<schema/>").unwrap();
    let grant = grant_file(&rule).unwrap();
    let encoded = serde_json::to_value(&grant).unwrap();
    assert_eq!(serde_json::from_value::<FileGrant>(encoded).unwrap(), grant);
    let access = ResourceAccess::prepare(Some(grant), None, vec![]).unwrap();
    assert_eq!(access.rule_uri(), Some(uri(&rule)));
    let document_uri = access.document_uri();
    let document_path = Url::parse(&document_uri).unwrap().to_file_path().unwrap();
    assert_eq!(document_path.parent(), Some(path.as_path()));
    assert_ne!(document_uri, uri(&path.join("document.xml")));
    assert_eq!(access.document_uri(), document_uri);
    let another = ResourceAccess::prepare(Some(grant_file(&rule).unwrap()), None, vec![]).unwrap();
    assert_ne!(another.document_uri(), document_uri);
    assert_eq!(read(&access, "main.xsd").unwrap(), b"<schema/>");
    assert_eq!(code(&access, "other.xsd"), "unauthorized");
    assert_eq!(code(&access, &uri(&sibling)), "unauthorized");
    for url in [
        "https://example.com/rule.xsd",
        "http://localhost/rule.xsd",
        "file://remote-host/rule.xsd",
    ] {
        assert_eq!(code(&access, url), "unsupported_url");
    }
    let syntax = ResourceAccess::prepare(None, None, vec![]).unwrap();
    assert_eq!(syntax.document_uri(), "urn:notepad:xml:document");
    assert_eq!(code(&syntax, "main.xsd"), "unauthorized");
}

#[test]
fn explicit_directories_allow_normal_relative_references_and_large_streams_but_not_escape() {
    let (_temp, path) = root();
    let base = path.join("base");
    std::fs::create_dir(&base).unwrap();
    std::fs::create_dir(base.join("nested")).unwrap();
    std::fs::write(base.join("normal.dtd"), b"<!ELEMENT root EMPTY>").unwrap();
    std::fs::write(path.join("outside.dtd"), b"not authorized").unwrap();
    let extra = path.join("extra");
    std::fs::create_dir(&extra).unwrap();
    std::fs::write(extra.join("shared.xsd"), b"shared").unwrap();
    let large = base.join("large.ent");
    std::fs::File::create(&large)
        .unwrap()
        .set_len(6 * 1024 * 1024)
        .unwrap();
    let access = ResourceAccess::prepare(
        None,
        Some(grant_directory(&base).unwrap()),
        vec![grant_directory(&extra).unwrap()],
    )
    .unwrap();
    let document_uri = access.document_uri();
    let virtual_path = Url::parse(&document_uri).unwrap().to_file_path().unwrap();
    std::fs::write(&virtual_path, b"not the in-memory document").unwrap();
    assert_eq!(code(&access, &document_uri), "unauthorized");
    assert_eq!(
        read(&access, "nested/../normal.dtd").unwrap(),
        b"<!ELEMENT root EMPTY>"
    );
    assert_eq!(read(&access, "../extra/shared.xsd").unwrap(), b"shared");
    assert_eq!(code(&access, "../outside.dtd"), "unauthorized");
    let mut loaded = access.open_resource("large.ent").unwrap();
    assert_eq!(
        std::io::copy(&mut loaded.reader, &mut std::io::sink()).unwrap(),
        6 * 1024 * 1024
    );
    assert_eq!(loaded.final_uri, uri(&large));
}

#[test]
fn file_and_parent_identity_changes_between_grant_and_prepare_are_rejected() {
    let (_temp, path) = root();
    let parent = path.join("rules");
    std::fs::create_dir(&parent).unwrap();
    let rule = parent.join("rule.xsd");
    std::fs::write(&rule, b"same bytes").unwrap();
    let grant = grant_file(&rule).unwrap();
    std::fs::rename(&rule, parent.join("old.xsd")).unwrap();
    std::fs::write(&rule, b"same bytes").unwrap();
    assert_eq!(
        ResourceAccess::prepare(Some(grant), None, vec![])
            .err()
            .unwrap()
            .code,
        "changed"
    );
    let grant = grant_directory(&parent).unwrap();
    std::fs::rename(&parent, path.join("old-rules")).unwrap();
    std::fs::create_dir(&parent).unwrap();
    std::fs::write(&rule, b"same bytes").unwrap();
    assert_eq!(
        ResourceAccess::prepare(None, Some(grant), vec![])
            .err()
            .unwrap()
            .code,
        "changed"
    );
}

#[test]
fn streamed_reads_reject_named_file_and_parent_replacement_and_content_change() {
    let (_temp, path) = root();
    for change in ["named", "parent", "content"] {
        let parent = path.join(change);
        std::fs::create_dir(&parent).unwrap();
        let file = parent.join("rule.ent");
        std::fs::write(&file, b"original data").unwrap();
        let access =
            ResourceAccess::prepare(None, Some(grant_directory(&parent).unwrap()), vec![]).unwrap();
        let mut loaded = access.open_resource("rule.ent").unwrap();
        let mut first = [0; 1];
        assert_eq!(loaded.reader.read(&mut first).unwrap(), 1);
        match change {
            "named" => {
                std::fs::rename(&file, parent.join("old.ent")).unwrap();
                std::fs::write(&file, b"original data").unwrap();
            }
            "parent" => {
                std::fs::rename(&parent, path.join("old-parent")).unwrap();
                std::fs::create_dir(&parent).unwrap();
                std::fs::write(&file, b"original data").unwrap();
            }
            _ => std::fs::OpenOptions::new()
                .write(true)
                .open(&file)
                .unwrap()
                .set_len(1)
                .unwrap(),
        }
        assert!(loaded.reader.read(&mut first).is_err());
    }
}

#[cfg(unix)]
#[test]
fn grants_and_references_reject_links_and_fifo_without_opening_a_blocking_stream() {
    use std::os::unix::{ffi::OsStrExt, fs::symlink};
    let (_temp, path) = root();
    let target = path.join("real.xsd");
    std::fs::write(&target, b"<schema/>").unwrap();
    let alias = path.join("link.xsd");
    symlink(&target, &alias).unwrap();
    assert_eq!(grant_file(&alias).err().unwrap().code, "link");
    let real = path.join("real");
    std::fs::create_dir(&real).unwrap();
    let parent_alias = path.join("parent-link");
    symlink(&real, &parent_alias).unwrap();
    assert_eq!(grant_directory(&parent_alias).err().unwrap().code, "link");
    let fifo = path.join("fifo.ent");
    let c_path = std::ffi::CString::new(fifo.as_os_str().as_bytes()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(c_path.as_ptr(), 0o600) }, 0);
    assert_eq!(grant_file(&fifo).err().unwrap().code, "not_file");
    let access =
        ResourceAccess::prepare(None, Some(grant_directory(&path).unwrap()), vec![]).unwrap();
    assert_eq!(code(&access, "link.xsd"), "link");
    assert_eq!(code(&access, "fifo.ent"), "not_file");
}

#[cfg(target_os = "linux")]
#[test]
fn non_utf8_native_file_and_directory_grants_roundtrip_and_read_the_original_bytes() {
    use std::os::unix::ffi::{OsStrExt, OsStringExt};
    let (_temp, path) = root();
    let directory = path.join(std::ffi::OsString::from_vec(b"rules-\xff".to_vec()));
    std::fs::create_dir(&directory).unwrap();
    let file = directory.join(std::ffi::OsString::from_vec(b"rule-\xfe.xsd".to_vec()));
    std::fs::write(&file, b"exact native file").unwrap();
    let lossy = PathBuf::from(file.to_string_lossy().into_owned());
    std::fs::create_dir_all(lossy.parent().unwrap()).unwrap();
    std::fs::write(&lossy, b"wrong display-name file").unwrap();
    let grant = grant_file(&file).unwrap();
    let encoded = serde_json::to_value(&grant).unwrap();
    assert_eq!(encoded["path"]["format"], "unixBytes");
    let decoded: FileGrant = serde_json::from_value(encoded.clone()).unwrap();
    assert_eq!(
        decoded.path.as_os_str().as_bytes(),
        file.as_os_str().as_bytes()
    );
    let access = ResourceAccess::prepare(Some(decoded), None, vec![]).unwrap();
    let rule_uri = access.rule_uri().unwrap();
    assert!(rule_uri.contains("%FF"));
    assert!(rule_uri.contains("%FE"));
    assert_eq!(read(&access, &rule_uri).unwrap(), b"exact native file");
    let directory_grant = grant_directory(&directory).unwrap();
    let decoded: DirectoryGrant =
        serde_json::from_slice(&serde_json::to_vec(&directory_grant).unwrap()).unwrap();
    assert_eq!(decoded, directory_grant);
    let directory_access = ResourceAccess::prepare(None, Some(decoded), vec![]).unwrap();
    assert_eq!(
        read(&directory_access, &rule_uri).unwrap(),
        b"exact native file"
    );
    let mut foreign = encoded.clone();
    foreign["path"]["format"] = "windowsUtf16".into();
    assert!(serde_json::from_value::<FileGrant>(foreign).is_err());
    let mut nul = encoded;
    nul["path"]["units"] = serde_json::json!([47, 0]);
    assert!(serde_json::from_value::<FileGrant>(nul).is_err());
}
