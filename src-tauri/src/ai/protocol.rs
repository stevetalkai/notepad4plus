// Fixed main OpenAICompatibleChatAPI and AnthropicMessagesAPI
// (AIProvider.swift 184-286, 478-571): one system and one user message, no
// streaming, temperature or retries; 4096 output tokens.
use super::{catalog::Provider, errors::AiError};
use serde_json::{json, Value};

const MAX_TOKENS: u32 = 4096;

pub(crate) fn chat_endpoint(base_url: &str) -> String {
    if base_url.ends_with('/') {
        format!("{base_url}chat/completions")
    } else {
        format!("{base_url}/chat/completions")
    }
}

/// `/messages`; an Anthropic host without a path gains `/v1`.
pub(crate) fn anthropic_endpoint(base_url: &str) -> String {
    let base = base_url.trim_end_matches('/');
    let bare_anthropic_host = reqwest::Url::parse(base).is_ok_and(|url| {
        let host = url.host_str().unwrap_or("").to_ascii_lowercase();
        (host == "anthropic.com" || host.ends_with(".anthropic.com"))
            && matches!(url.path(), "" | "/")
    });
    if bare_anthropic_host {
        format!("{base}/v1/messages")
    } else {
        format!("{base}/messages")
    }
}

pub(crate) fn models_endpoint(base_url: &str) -> String {
    format!("{}/models", base_url.trim_end_matches('/'))
}

pub(crate) fn openai_body(provider: Provider, model: &str, system: &str, user: &str) -> Value {
    let mut body = json!({
        "model": model,
        "messages": [
            { "role": "system", "content": system },
            { "role": "user", "content": user },
        ],
    });
    // OpenAI's current models take max_completion_tokens; compatible services keep max_tokens.
    let key = if provider == Provider::OpenAi {
        "max_completion_tokens"
    } else {
        "max_tokens"
    };
    body[key] = json!(MAX_TOKENS);
    body
}

pub(crate) fn anthropic_body(model: &str, system: &str, user: &str) -> Value {
    json!({
        "model": model,
        "max_tokens": MAX_TOKENS,
        "system": system,
        "messages": [{ "role": "user", "content": user }],
    })
}

fn preview(body: &[u8]) -> String {
    String::from_utf8_lossy(body).chars().take(300).collect()
}

pub(crate) fn parse_openai(
    provider: Provider,
    model: &str,
    body: &[u8],
) -> Result<String, AiError> {
    let value: Value =
        serde_json::from_slice(body).map_err(|_| AiError::decoding(preview(body)))?;
    let message = &value["choices"][0]["message"];
    if let Some(content) = message["content"].as_str() {
        let content = content.trim();
        if !content.is_empty() {
            return Ok(content.to_string());
        }
    }
    let reasoning = message["reasoning_content"].as_str().unwrap_or("").trim();
    if !reasoning.is_empty() {
        return Err(AiError::EmptyContent {
            provider,
            model: model.to_string(),
        });
    }
    Err(AiError::decoding(preview(body)))
}

/// Text blocks joined in order; thinking and other block types are skipped.
pub(crate) fn parse_anthropic(body: &[u8]) -> Result<String, AiError> {
    let value: Value =
        serde_json::from_slice(body).map_err(|_| AiError::decoding(preview(body)))?;
    let text: String = value["content"]
        .as_array()
        .map(|blocks| {
            blocks
                .iter()
                .filter(|block| block["type"] == "text")
                .filter_map(|block| block["text"].as_str())
                .collect()
        })
        .unwrap_or_default();
    if text.is_empty() {
        return Err(AiError::decoding(preview(body)));
    }
    Ok(text)
}

/// A valid OpenAI model list: `{ "object": "list", "data": [...] }`.
pub(crate) fn is_model_list(body: &[u8]) -> bool {
    serde_json::from_slice::<Value>(body)
        .is_ok_and(|value| value["object"] == "list" && value["data"].is_array())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endpoints_and_bodies_follow_each_protocol() {
        assert_eq!(
            chat_endpoint("https://api.deepseek.com"),
            "https://api.deepseek.com/chat/completions"
        );
        assert_eq!(
            chat_endpoint("http://127.0.0.1:9/v1/"),
            "http://127.0.0.1:9/v1/chat/completions"
        );
        assert_eq!(
            anthropic_endpoint("https://api.anthropic.com"),
            "https://api.anthropic.com/v1/messages"
        );
        assert_eq!(
            anthropic_endpoint("https://api.anthropic.com/v1/"),
            "https://api.anthropic.com/v1/messages"
        );
        assert_eq!(
            anthropic_endpoint("https://proxy.test/claude"),
            "https://proxy.test/claude/messages"
        );
        assert_eq!(
            models_endpoint("https://api.openai.com/v1/"),
            "https://api.openai.com/v1/models"
        );

        let openai = openai_body(Provider::OpenAi, "gpt", "sys", "user");
        assert_eq!(openai["max_completion_tokens"], 4096);
        assert!(
            openai.get("max_tokens").is_none()
                && openai.get("stream").is_none()
                && openai.get("temperature").is_none()
        );
        assert_eq!(
            openai["messages"][0],
            json!({ "role": "system", "content": "sys" })
        );
        for provider in [
            Provider::DeepSeek,
            Provider::Zhipu,
            Provider::OpenRouter,
            Provider::Unknown,
        ] {
            let body = openai_body(provider, "m", "s", "u");
            assert_eq!(body["max_tokens"], 4096);
            assert!(body.get("max_completion_tokens").is_none());
        }
        let anthropic = anthropic_body("claude", "sys", "user");
        assert_eq!(
            anthropic,
            json!({ "model": "claude", "max_tokens": 4096, "system": "sys",
            "messages": [{ "role": "user", "content": "user" }] })
        );
    }

    #[test]
    fn responses_parse_like_the_original() {
        let ok = br#"{"choices":[{"message":{"content":"  hi \n"}}]}"#;
        assert_eq!(parse_openai(Provider::OpenAi, "m", ok).unwrap(), "hi");
        let reasoning =
            br#"{"choices":[{"message":{"content":"","reasoning_content":"thinking"}}]}"#;
        assert!(matches!(
            parse_openai(Provider::DeepSeek, "r1", reasoning),
            Err(AiError::EmptyContent { .. })
        ));
        assert!(matches!(
            parse_openai(Provider::OpenAi, "m", b"oops"),
            Err(AiError::Decoding { .. })
        ));
        let anthropic = br#"{"content":[{"type":"thinking","thinking":"x"},{"type":"text","text":"A "},{"type":"text","text":"B"}]}"#;
        assert_eq!(parse_anthropic(anthropic).unwrap(), "A B");
        assert!(parse_anthropic(br#"{"content":[]}"#).is_err());
        assert!(is_model_list(br#"{"object":"list","data":[]}"#));
        assert!(!is_model_list(br#"{"object":"list"}"#));
    }
}
