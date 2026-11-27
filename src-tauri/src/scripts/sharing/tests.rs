use super::*;

#[test]
fn a_share_has_one_owner_and_window_close_cancels_it() {
    let temp = tempfile::tempdir().unwrap();
    let shares = ScriptShares::new(temp.path().join("share"));
    let first = shares.begin().unwrap();
    assert!(shares.begin().is_err());
    let cancel = first.cancel.clone();
    drop(first);
    assert!(cancel.load(Ordering::SeqCst));
    let second = shares.begin().unwrap();
    shares.cancel();
    assert!(second.cancel.load(Ordering::SeqCst));
    drop(second);
    assert!(shares.begin().is_err());
}

#[test]
fn requests_reject_caller_paths_and_unknown_targets() {
    let request = r#"{"id":"draft","version":"v1","locale":"zh-Hans","target":"email"}"#;
    assert!(serde_json::from_str::<ShareRequest>(request).is_ok());
    let path = request.replace("\"target\"", "\"path\":\"/tmp/user-file\",\"target\"");
    assert!(serde_json::from_str::<ShareRequest>(&path).is_err());
    assert!(serde_json::from_str::<ShareRequest>(&request.replace("email", "arbitrary")).is_err());
}
