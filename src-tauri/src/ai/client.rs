// Fixed main AIProvider actor (AIProvider.swift 430-613): every call reads the
// saved configuration, sends one request (60 s between packets, 90 s in all)
// and maps failures to the original error kinds.
use super::{
    catalog::{sanitize_base_url, Provider},
    errors::{classify, AiError},
    protocol,
    settings::usable_key,
};
use reqwest::{Client, Response, Url};
use std::time::Duration;

#[derive(Clone, Debug)]
pub(crate) struct Configuration {
    pub base_url: String,
    pub model: String,
    pub key: String,
    /// Tests name the protocol for a local server; the app detects it.
    pub provider: Option<Provider>,
}

impl Configuration {
    pub(crate) fn provider(&self) -> Provider {
        self.provider
            .unwrap_or_else(|| Provider::detect(&self.base_url))
    }
}

fn client() -> Result<Client, AiError> {
    Client::builder()
        .read_timeout(Duration::from_secs(60))
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|error| AiError::Network {
            detail: error.to_string(),
        })
}

/// HTTPS anywhere; plain HTTP only to this computer (like the original's
/// App Transport Security, which allowed local networking only).
fn checked_url(endpoint: &str) -> Result<Url, AiError> {
    let url = Url::parse(endpoint).map_err(|_| AiError::InvalidUrl)?;
    let local = url.host_str().is_some_and(|host| {
        matches!(host, "localhost" | "127.0.0.1" | "[::1]" | "::1") || host.ends_with(".localhost")
    });
    match url.scheme() {
        "https" => Ok(url),
        "http" if local => Ok(url),
        _ => Err(AiError::InvalidUrl),
    }
}

fn network(error: reqwest::Error) -> AiError {
    AiError::Network {
        detail: error.to_string(),
    }
}

async fn body(response: Response) -> Result<(u16, Vec<u8>), AiError> {
    let status = response.status().as_u16();
    let bytes = response.bytes().await.map_err(network)?;
    Ok((status, bytes.to_vec()))
}

pub(crate) async fn complete(
    configuration: &Configuration,
    system: &str,
    user: &str,
) -> Result<String, AiError> {
    let key = usable_key(&configuration.key).ok_or(AiError::MissingApiKey)?;
    let model = configuration.model.trim_matches([' ', '\t']);
    let provider = configuration.provider();
    let client = client()?;
    let base = sanitize_base_url(&configuration.base_url);
    let base = base.as_str();
    let (status, bytes) = if provider == Provider::Anthropic {
        let url = checked_url(&protocol::anthropic_endpoint(base))?;
        let response = client
            .post(url)
            .header("x-api-key", key)
            .header("anthropic-version", "2023-06-01")
            .header("Content-Type", "application/json")
            .body(protocol::anthropic_body(model, system, user).to_string())
            .send()
            .await
            .map_err(network)?;
        body(response).await?
    } else {
        let url = checked_url(&protocol::chat_endpoint(base))?;
        let response = client
            .post(url)
            .bearer_auth(key)
            .header("Content-Type", "application/json")
            .body(protocol::openai_body(provider, model, system, user).to_string())
            .send()
            .await
            .map_err(network)?;
        body(response).await?
    };
    if !(200..300).contains(&status) {
        return Err(classify(
            provider,
            model,
            status,
            &String::from_utf8_lossy(&bytes),
        ));
    }
    if provider == Provider::Anthropic {
        protocol::parse_anthropic(&bytes)
    } else {
        protocol::parse_openai(provider, model, &bytes)
    }
}

/// Settings → AI → Test connection: OpenAI lists models; others answer "OK".
pub(crate) async fn test_connection(configuration: &Configuration) -> Result<String, AiError> {
    let provider = configuration.provider();
    if provider != Provider::OpenAi {
        return complete(
            configuration,
            "You are a helpful assistant.",
            "Reply with exactly: OK",
        )
        .await;
    }
    let key = usable_key(&configuration.key).ok_or(AiError::MissingApiKey)?;
    let url = checked_url(&protocol::models_endpoint(&sanitize_base_url(
        &configuration.base_url,
    )))?;
    let response = client()?
        .get(url)
        .bearer_auth(key)
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(network)?;
    let (status, bytes) = body(response).await?;
    if !(200..300).contains(&status) {
        return Err(classify(
            provider,
            &configuration.model,
            status,
            &String::from_utf8_lossy(&bytes),
        ));
    }
    if !protocol::is_model_list(&bytes) {
        return Err(AiError::decoding(
            String::from_utf8_lossy(&bytes).chars().take(300).collect(),
        ));
    }
    // The renderer shows settings.ai.connection_valid for this marker.
    Ok(String::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_http_is_limited_to_this_computer() {
        assert!(checked_url("https://api.openai.com/v1/chat/completions").is_ok());
        assert!(checked_url("http://localhost:11434/v1/chat/completions").is_ok());
        assert!(checked_url("http://127.0.0.1:8080/v1/chat/completions").is_ok());
        assert!(checked_url("http://[::1]:8080/v1").is_ok());
        assert_eq!(
            checked_url("http://example.com/v1").unwrap_err(),
            AiError::InvalidUrl
        );
        assert_eq!(checked_url("ftp://x/v1").unwrap_err(), AiError::InvalidUrl);
        assert_eq!(checked_url("not a url").unwrap_err(), AiError::InvalidUrl);
    }
}
