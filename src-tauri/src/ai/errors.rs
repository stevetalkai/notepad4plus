// Fixed main AIProviderError and classifyHTTPError (AIProvider.swift 5-41,
// 615-699). The renderer turns each kind into the original message.
use super::catalog::Provider;
use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum AiError {
    MissingApiKey,
    InvalidUrl,
    Network {
        detail: String,
    },
    InvalidApiKey {
        provider: Provider,
    },
    ProviderBusy {
        provider: Provider,
        model: String,
    },
    RateLimited {
        provider: Provider,
        model: String,
    },
    ModelUnavailable {
        provider: Provider,
        model: String,
    },
    ServiceUnavailable {
        provider: Provider,
    },
    EmptyContent {
        provider: Provider,
        model: String,
    },
    Http {
        status: u16,
        body: String,
    },
    Decoding {
        detail: String,
    },
    Cancelled,
    TimedOut {
        seconds: u64,
    },
    /// The settings file could not be written.
    Storage {
        detail: String,
    },
    /// Only the main and script windows may use AI.
    Forbidden,
}

impl AiError {
    pub(crate) fn decoding(detail: String) -> Self {
        AiError::Decoding { detail }
    }
}

/// The JSON sent to the renderer: `{ code: "aiFailed", kind, ... }`.
#[derive(Serialize)]
pub(crate) struct AiFailure {
    code: &'static str,
    #[serde(flatten)]
    error: AiError,
}

impl From<AiError> for AiFailure {
    fn from(error: AiError) -> Self {
        AiFailure {
            code: "aiFailed",
            error,
        }
    }
}

struct Payload {
    code: String,
    message: String,
}

/// `error.{code, message|msg}` first, then the same fields at the top level.
fn payload(body: &str) -> Payload {
    let value: Value = serde_json::from_str(body).unwrap_or(Value::Null);
    let source = if value["error"].is_object() {
        &value["error"]
    } else {
        &value
    };
    let code = match &source["code"] {
        Value::String(text) => text.clone(),
        Value::Number(number) => number.to_string(),
        _ => String::new(),
    };
    let message = source["message"]
        .as_str()
        .or_else(|| source["msg"].as_str())
        .unwrap_or("")
        .to_string();
    Payload { code, message }
}

pub(crate) fn classify(provider: Provider, model: &str, status: u16, body: &str) -> AiError {
    let model = model.to_string();
    if status == 401 || status == 403 {
        return AiError::InvalidApiKey { provider };
    }
    if provider == Provider::Anthropic {
        return match status {
            429 => AiError::RateLimited { provider, model },
            529 => AiError::ProviderBusy { provider, model },
            404 => AiError::ModelUnavailable { provider, model },
            500.. => AiError::ServiceUnavailable { provider },
            _ => AiError::Http {
                status,
                body: body.to_string(),
            },
        };
    }
    let details = payload(body);
    let message = details.message.to_lowercase();
    if status == 429 {
        if provider == Provider::Zhipu && details.code == "1305" {
            return AiError::ProviderBusy { provider, model };
        }
        if ["访问量过大", "too many requests", "rate limit", "quota"]
            .iter()
            .any(|marker| message.contains(marker))
        {
            return AiError::RateLimited { provider, model };
        }
        return AiError::ProviderBusy { provider, model };
    }
    let missing_model = message.contains("model")
        && [
            "not found",
            "does not exist",
            "unavailable",
            "不存在",
            "不可用",
        ]
        .iter()
        .any(|marker| message.contains(marker));
    if status == 404 || missing_model {
        return AiError::ModelUnavailable { provider, model };
    }
    if status >= 500 {
        return AiError::ServiceUnavailable { provider };
    }
    AiError::Http {
        status,
        body: body.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn http_errors_are_classified_like_the_original() {
        let open = |status, body| classify(Provider::OpenAi, "m", status, body);
        assert!(matches!(open(401, ""), AiError::InvalidApiKey { .. }));
        assert!(matches!(open(403, ""), AiError::InvalidApiKey { .. }));
        assert!(matches!(
            open(429, r#"{"error":{"message":"Rate limit reached"}}"#),
            AiError::RateLimited { .. }
        ));
        assert!(matches!(open(429, "{}"), AiError::ProviderBusy { .. }));
        assert!(matches!(
            classify(
                Provider::Zhipu,
                "glm",
                429,
                r#"{"error":{"code":"1305","message":"quota"}}"#
            ),
            AiError::ProviderBusy { .. }
        ));
        assert!(matches!(
            classify(
                Provider::Zhipu,
                "glm",
                429,
                r#"{"code":1302,"msg":"您的账户访问量过大"}"#
            ),
            AiError::RateLimited { .. }
        ));
        assert!(matches!(open(404, ""), AiError::ModelUnavailable { .. }));
        assert!(matches!(
            open(
                400,
                r#"{"error":{"message":"The model `x` does not exist"}}"#
            ),
            AiError::ModelUnavailable { .. }
        ));
        assert!(matches!(open(503, ""), AiError::ServiceUnavailable { .. }));
        assert_eq!(
            open(400, "bad"),
            AiError::Http {
                status: 400,
                body: "bad".into()
            }
        );
        let anthropic = |status| classify(Provider::Anthropic, "c", status, "");
        assert!(matches!(anthropic(429), AiError::RateLimited { .. }));
        assert!(matches!(anthropic(529), AiError::ProviderBusy { .. }));
        assert!(matches!(anthropic(404), AiError::ModelUnavailable { .. }));
        assert!(matches!(anthropic(500), AiError::ServiceUnavailable { .. }));
        assert!(matches!(anthropic(400), AiError::Http { status: 400, .. }));
        let json = serde_json::to_value(AiFailure::from(AiError::RateLimited {
            provider: Provider::OpenRouter,
            model: "x".into(),
        }))
        .unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "code": "aiFailed", "kind": "rateLimited", "provider": "openRouter", "model": "x" })
        );
    }
}
