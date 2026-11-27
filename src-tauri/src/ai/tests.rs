// Real HTTP round trips against a local server, like fixed main
// SQLAssistantHTTPIntegrationTests with SQLFakeHTTPServer.
use super::{
    catalog::Provider,
    client::{complete, test_connection, Configuration},
    commands::{tracked, AiState},
    errors::AiError,
    settings::{tests::MemorySecrets, AiSettingsStore},
};
use serde_json::Value;
use std::{
    io::{Read, Write},
    net::TcpListener,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

#[derive(Clone, Debug)]
struct Seen {
    head: String,
    body: String,
}

/// Answers each connection with `status` and `body` after `delay`.
fn server(status: u16, body: &'static str, delay: Duration) -> (String, Arc<Mutex<Vec<Seen>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let record = seen.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { break };
            let mut data = Vec::new();
            let mut buffer = [0u8; 4096];
            let (head, body_start) = loop {
                let read = stream.read(&mut buffer).unwrap_or(0);
                if read == 0 {
                    break (String::new(), 0);
                }
                data.extend_from_slice(&buffer[..read]);
                if let Some(at) = data.windows(4).position(|window| window == b"\r\n\r\n") {
                    break (String::from_utf8_lossy(&data[..at]).to_string(), at + 4);
                }
            };
            let length = head
                .lines()
                .find_map(|line| {
                    line.to_ascii_lowercase()
                        .strip_prefix("content-length:")
                        .map(|value| value.trim().parse::<usize>().unwrap_or(0))
                })
                .unwrap_or(0);
            while data.len() < body_start + length {
                let read = stream.read(&mut buffer).unwrap_or(0);
                if read == 0 {
                    break;
                }
                data.extend_from_slice(&buffer[..read]);
            }
            let request_body =
                String::from_utf8_lossy(&data[body_start.min(data.len())..]).to_string();
            record.lock().unwrap().push(Seen {
                head,
                body: request_body,
            });
            std::thread::sleep(delay);
            let reply = format!(
                "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(reply.as_bytes());
        }
    });
    (format!("http://127.0.0.1:{}/v1", address.port()), seen)
}

fn configuration(base_url: &str, provider: Option<Provider>) -> Configuration {
    Configuration {
        base_url: base_url.into(),
        model: "test-model".into(),
        key: "sk-local".into(),
        provider,
    }
}

fn run<T>(future: impl std::future::Future<Output = T>) -> T {
    tauri::async_runtime::block_on(future)
}

#[test]
fn openai_compatible_requests_send_one_bearer_json_call() {
    let (base, seen) = server(
        200,
        r#"{"choices":[{"message":{"content":" done "}}]}"#,
        Duration::ZERO,
    );
    let text = run(complete(
        &configuration(&format!("{base}/\n"), None),
        "system text",
        "user 中文",
    ))
    .unwrap();
    assert_eq!(text, "done");
    let seen = seen.lock().unwrap().clone();
    assert_eq!(seen.len(), 1);
    assert!(
        seen[0]
            .head
            .starts_with("POST /v1/chat/completions HTTP/1.1"),
        "{}",
        seen[0].head
    );
    let head = seen[0].head.to_ascii_lowercase();
    assert!(
        head.contains("authorization: bearer sk-local")
            && head.contains("content-type: application/json")
    );
    let body: Value = serde_json::from_str(&seen[0].body).unwrap();
    assert_eq!(body["messages"][1]["content"], "user 中文");
    assert_eq!(
        body["max_tokens"], 4096,
        "a local server is an unknown provider"
    );
}

#[test]
fn anthropic_requests_use_the_messages_api_headers() {
    let (base, seen) = server(
        200,
        r#"{"content":[{"type":"text","text":"A"},{"type":"text","text":"B"}]}"#,
        Duration::ZERO,
    );
    let text = run(complete(
        &configuration(&base, Some(Provider::Anthropic)),
        "sys",
        "u",
    ))
    .unwrap();
    assert_eq!(text, "AB");
    let seen = seen.lock().unwrap().clone();
    assert!(seen[0].head.starts_with("POST /v1/messages HTTP/1.1"));
    let head = seen[0].head.to_ascii_lowercase();
    assert!(head.contains("x-api-key: sk-local") && head.contains("anthropic-version: 2023-06-01"));
    assert!(!head.contains("authorization:"));
    assert_eq!(
        serde_json::from_str::<Value>(&seen[0].body).unwrap()["system"],
        "sys"
    );
}

#[test]
fn http_failures_are_classified_after_a_single_request() {
    for (status, kind) in [
        (401, "invalidApiKey"),
        (404, "modelUnavailable"),
        (429, "providerBusy"),
        (500, "serviceUnavailable"),
        (400, "http"),
    ] {
        let (base, seen) = server(status, r#"{"error":{"message":"nope"}}"#, Duration::ZERO);
        let error = run(complete(&configuration(&base, None), "s", "u")).unwrap_err();
        let json = serde_json::to_value(&error).unwrap();
        assert_eq!(json["kind"], kind, "{status}");
        assert_eq!(seen.lock().unwrap().len(), 1, "no retry for {status}");
    }
    let (base, _) = server(
        200,
        r#"{"choices":[{"message":{"content":"","reasoning_content":"r"}}]}"#,
        Duration::ZERO,
    );
    assert!(matches!(
        run(complete(&configuration(&base, None), "s", "u")),
        Err(AiError::EmptyContent { .. })
    ));
}

#[test]
fn missing_keys_and_remote_plain_http_never_send_requests() {
    let (base, seen) = server(200, "{}", Duration::ZERO);
    let mut blank = configuration(&base, None);
    blank.key = " \t".into();
    assert_eq!(
        run(complete(&blank, "s", "u")).unwrap_err(),
        AiError::MissingApiKey
    );
    assert!(seen.lock().unwrap().is_empty());
    assert_eq!(
        run(complete(
            &configuration("http://example.com/v1", None),
            "s",
            "u"
        ))
        .unwrap_err(),
        AiError::InvalidUrl
    );
    let refused = run(complete(
        &configuration("http://127.0.0.1:9/v1", None),
        "s",
        "u",
    ))
    .unwrap_err();
    assert!(matches!(refused, AiError::Network { .. }));
}

#[test]
fn connection_tests_list_openai_models_or_ask_others_for_ok() {
    let (base, seen) = server(200, r#"{"object":"list","data":[]}"#, Duration::ZERO);
    assert_eq!(
        run(test_connection(&configuration(
            &format!("{base}/"),
            Some(Provider::OpenAi)
        )))
        .unwrap(),
        ""
    );
    let seen = seen.lock().unwrap().clone();
    assert!(seen[0].head.starts_with("GET /v1/models HTTP/1.1"));
    assert!(seen[0]
        .head
        .to_ascii_lowercase()
        .contains("accept: application/json"));
    let (base, seen) = server(
        200,
        r#"{"choices":[{"message":{"content":"OK"}}]}"#,
        Duration::ZERO,
    );
    assert_eq!(
        run(test_connection(&configuration(&base, None))).unwrap(),
        "OK"
    );
    assert!(seen.lock().unwrap()[0]
        .body
        .contains("Reply with exactly: OK"));
}

#[test]
fn requests_time_out_and_cancel_promptly() {
    let state = AiState::new(AiSettingsStore::load(
        None,
        Box::new(Arc::new(MemorySecrets::default())),
    ));
    let (base, _) = server(
        200,
        r#"{"choices":[{"message":{"content":"late"}}]}"#,
        Duration::from_secs(3),
    );
    let started = Instant::now();
    let slow = configuration(&base, None);
    let result = run(tracked(&state, "timeout".into(), 1, async move {
        complete(&slow, "s", "u").await
    }));
    assert_eq!(result.unwrap_err(), AiError::TimedOut { seconds: 1 });
    assert!(started.elapsed() < Duration::from_secs(3));

    let state = Arc::new(state);
    let canceller = state.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(300));
        canceller.cancel("cancel-me");
    });
    let started = Instant::now();
    let slow = configuration(&base, None);
    let result = run(tracked(&state, "cancel-me".into(), 30, async move {
        complete(&slow, "s", "u").await
    }));
    assert_eq!(result.unwrap_err(), AiError::Cancelled);
    assert!(started.elapsed() < Duration::from_secs(2));
}
