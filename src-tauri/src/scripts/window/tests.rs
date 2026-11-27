use super::channel::{check_size, parse_request, window_title, ActionLease, Channel};
use serde_json::json;
use std::{
    sync::{mpsc::TryRecvError, Arc},
    time::{Duration, Instant},
};

fn live(channel: &Channel) -> String {
    let session = channel.begin_window().unwrap();
    channel.activate(&session).unwrap();
    session
}

#[test]
fn action_shape_and_names_do_not_accept_arbitrary_native_commands() {
    for value in [
        json!(null),
        json!(["runCurrent"]),
        json!({"name":"runCurrent"}),
        json!({"name":"runCurrent","payload":null,"path":"/tmp/user-file"}),
        json!({"name":"execute_command","payload":{"args":[]}}),
        json!({"name":"setShortcut","payload":{"args":[1]}}),
        json!({"name":"formatCode","payload":{"args":[]}}),
    ] {
        assert_eq!(
            parse_request(value).err().unwrap().code,
            "scriptWindowUnavailable"
        );
    }
    for name in [
        "setSource",
        "setShortcutSlot",
        "runPinnedMenu",
        "runShortcut",
        "retryLibrary",
        "demo.openSample",
        "flush",
        "quit",
    ] {
        assert_eq!(
            parse_request(json!({"name":name,"payload":{"args":[]}}))
                .unwrap()
                .name,
            name
        );
    }
}

#[test]
fn window_url_requires_one_exact_view_and_session_before_generation_checks() {
    let id = uuid::Uuid::new_v4().to_string();
    let url = tauri::Url::parse(&format!(
        "http://tauri.localhost/index.html?view=script&session={id}"
    ))
    .unwrap();
    assert_eq!(super::session_from_url(&url).unwrap(), id);
    for query in [
        "view=script".to_owned(),
        format!("view=main&session={id}"),
        "view=script&session=unregistered".to_owned(),
        format!("view=script&view=script&session={id}"),
        format!("view=script&session={id}&session={id}"),
    ] {
        let url = tauri::Url::parse(&format!("http://tauri.localhost/index.html?{query}")).unwrap();
        assert_eq!(
            super::session_from_url(&url).err().unwrap().code,
            "scriptWindowChanged"
        );
    }
}

#[test]
fn cached_native_title_accepts_translations_without_scanning_unbounded_text() {
    let channel = Channel::default();
    channel
        .publish(json!({"title":"JavaScript 脚本🙂"}))
        .unwrap();
    assert_eq!(
        channel.title().unwrap().as_deref(),
        Some("JavaScript 脚本🙂")
    );
    assert!(window_title(&json!({"title":"界".repeat(256)})).is_some());
    assert!(window_title(&json!({"title":"界".repeat(257)})).is_none());
    assert!(window_title(&json!({"title":12})).is_none());
}

#[test]
fn value_limits_count_utf8_and_escaped_json_without_character_guessing() {
    let value = json!({"text":"中文🙂\n\u{0000}"});
    let exact = serde_json::to_vec(&value).unwrap().len();
    assert!(check_size(&value, exact).is_ok());
    assert_eq!(
        check_size(&value, exact - 1).err().unwrap().code,
        "scriptWindowUnavailable"
    );
}

#[test]
fn cached_frames_keep_monotonic_revision_across_close_and_reopen() {
    let channel = Channel::default();
    assert_eq!(
        channel.publish(json!({"source":"first"})).unwrap().revision,
        1
    );
    let first = live(&channel);
    assert_eq!(
        channel.read(&first).unwrap().unwrap().state["source"],
        "first"
    );
    channel.closed();
    assert_eq!(
        channel
            .publish(json!({"source":"second"}))
            .unwrap()
            .revision,
        2
    );
    let second = live(&channel);
    assert_eq!(channel.read(&second).unwrap().unwrap().revision, 2);
    assert_eq!(
        channel.read(&first).err().unwrap().code,
        "scriptWindowChanged"
    );
}

#[test]
fn actual_creation_can_read_cache_but_cannot_issue_an_action() {
    let channel = Channel::default();
    channel.publish(json!({"ready":true})).unwrap();
    let session = channel.begin_window().unwrap();
    assert!(channel.read(&session).unwrap().is_some());
    assert_eq!(
        channel.begin_action(&session).err().unwrap().code,
        "scriptWindowChanged"
    );
    channel.activate(&session).unwrap();
    assert!(channel.begin_action(&session).is_ok());
}

#[test]
fn only_one_action_is_pending_and_false_response_is_not_changed_to_success() {
    let channel = Channel::default();
    let session = live(&channel);
    let (id, receiver) = channel.begin_action(&session).unwrap();
    assert_eq!(
        channel.begin_action(&session).err().unwrap().code,
        "scriptWindowUnavailable"
    );
    channel
        .finish(
            &id,
            json!({"ok":false,"error":{"code":"scriptLibraryWrite"}}),
        )
        .unwrap();
    assert_eq!(receiver.recv().unwrap().unwrap()["ok"], false);
    assert!(channel.begin_action(&session).is_ok());
}

#[test]
fn a_wrong_or_repeated_reply_never_consumes_the_current_request() {
    let channel = Channel::default();
    let session = live(&channel);
    let (id, receiver) = channel.begin_action(&session).unwrap();
    assert_eq!(
        channel.finish("other-id", json!({})).err().unwrap().code,
        "scriptWindowChanged"
    );
    assert!(matches!(receiver.try_recv(), Err(TryRecvError::Empty)));
    channel.finish(&id, json!("ack")).unwrap();
    assert_eq!(receiver.recv().unwrap().unwrap(), "ack");
    assert!(channel.finish(&id, json!("late")).is_err());
}

#[test]
fn close_ends_pending_and_old_destroyed_cannot_close_a_new_generation() {
    let channel = Channel::default();
    let first = live(&channel);
    let (old_id, old_receiver) = channel.begin_action(&first).unwrap();
    assert!(channel.closed_generation(&first));
    assert_eq!(
        old_receiver.recv().unwrap().err().unwrap().code,
        "scriptWindowChanged"
    );
    let second = live(&channel);
    let (new_id, new_receiver) = channel.begin_action(&second).unwrap();
    assert!(!channel.closed_generation(&first));
    assert!(channel.finish(&old_id, json!("old")).is_err());
    assert!(channel.begin_action(&first).is_err());
    channel.finish(&new_id, json!("new")).unwrap();
    assert_eq!(new_receiver.recv().unwrap().unwrap(), "new");
}

#[test]
fn main_shutdown_clears_cache_requests_and_disallows_window_recreation() {
    let channel = Channel::default();
    let session = live(&channel);
    channel.publish(json!({"source":"private"})).unwrap();
    let (id, receiver) = channel.begin_action(&session).unwrap();
    channel.shutdown();
    assert_eq!(
        receiver.recv().unwrap().err().unwrap().code,
        "scriptWindowChanged"
    );
    assert!(channel.read(&session).is_err());
    assert!(channel.publish(json!({})).is_err());
    assert!(channel.finish(&id, json!({})).is_err());
    assert!(channel.begin_window().is_err());
}

#[test]
fn expiry_rejects_late_reply_and_preserves_the_next_requests_identity() {
    let channel = Channel::default();
    let session = live(&channel);
    let (old_id, old_receiver) = channel
        .begin_action_at(&session, Instant::now() - Duration::from_secs(1))
        .unwrap();
    let (new_id, new_receiver) = channel.begin_action(&session).unwrap();
    assert_eq!(
        old_receiver.recv().unwrap().err().unwrap().code,
        "scriptWindowChanged"
    );
    assert!(channel.finish(&old_id, json!("late")).is_err());
    channel.finish(&new_id, json!("current")).unwrap();
    assert_eq!(new_receiver.recv().unwrap().unwrap(), "current");
}

#[test]
fn abandoning_a_future_clears_only_its_own_pending_request() {
    let channel = Arc::new(Channel::default());
    let session = live(&channel);
    let (id, receiver) = channel.begin_action(&session).unwrap();
    let lease = ActionLease {
        channel: channel.clone(),
        id: id.clone(),
    };
    channel.finish(&id, json!(true)).unwrap();
    assert_eq!(receiver.recv().unwrap().unwrap(), true);
    let (next, next_receiver) = channel.begin_action(&session).unwrap();
    drop(lease);
    assert!(matches!(next_receiver.try_recv(), Err(TryRecvError::Empty)));
    channel.abandon(&next);
    assert_eq!(
        next_receiver.recv().unwrap().err().unwrap().code,
        "scriptWindowChanged"
    );
}

#[test]
fn closing_with_a_failed_destroy_can_resume_the_same_window() {
    let channel = Channel::default();
    let session = live(&channel);
    let (_, receiver) = channel.begin_action(&session).unwrap();
    channel.begin_close(&session).unwrap();
    assert_eq!(
        receiver.recv().unwrap().err().unwrap().code,
        "scriptWindowChanged"
    );
    assert!(channel.authorize(&session, false).is_err());
    channel.resume(&session);
    assert!(channel.begin_action(&session).is_ok());
}

#[test]
fn invalid_state_never_overwrites_the_last_confirmed_frame() {
    let channel = Channel::default();
    let session = live(&channel);
    channel.publish(json!({"source":"keep"})).unwrap();
    assert!(channel.publish(json!(null)).is_err());
    assert!(channel.publish(json!([])).is_err());
    let frame = channel.read(&session).unwrap().unwrap();
    assert_eq!(frame.revision, 1);
    assert_eq!(frame.state["source"], "keep");
}
