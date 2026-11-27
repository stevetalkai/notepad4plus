// Fixed main AIModelCatalog (AIProvider.swift 92-179): providers are known
// only by the Base URL host; model lists are static recommendations.
use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Provider {
    OpenAi,
    DeepSeek,
    Zhipu,
    OpenRouter,
    Anthropic,
    Unknown,
}

pub(crate) const DEFAULT_BASE_URL: &str = "https://api.openai.com/v1";
pub(crate) const DEFAULT_MODEL: &str = "gpt-5.4-mini";

/// The known-provider menu order; `Unknown` is never offered.
pub(crate) const KNOWN: [Provider; 5] = [
    Provider::OpenAi,
    Provider::DeepSeek,
    Provider::Zhipu,
    Provider::OpenRouter,
    Provider::Anthropic,
];

/// The first line that is not blank, trimmed (pasted text keeps one line).
pub(crate) fn sanitize_base_url(text: &str) -> String {
    text.lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("")
        .to_string()
}

pub(crate) fn host(base_url: &str) -> Option<String> {
    let base = sanitize_base_url(base_url);
    let parsed = reqwest::Url::parse(&base)
        .ok()
        .filter(|url| url.host_str().is_some())
        .or_else(|| reqwest::Url::parse(&format!("https://{base}")).ok())?;
    parsed.host_str().map(str::to_ascii_lowercase)
}

impl Provider {
    pub(crate) fn detect(base_url: &str) -> Provider {
        let Some(host) = host(base_url) else {
            return Provider::Unknown;
        };
        let matches = |domain: &str| host == domain || host.ends_with(&format!(".{domain}"));
        if matches("openai.com") {
            Provider::OpenAi
        } else if matches("deepseek.com") {
            Provider::DeepSeek
        } else if matches("bigmodel.cn") {
            Provider::Zhipu
        } else if matches("openrouter.ai") {
            Provider::OpenRouter
        } else if matches("anthropic.com") {
            Provider::Anthropic
        } else {
            Provider::Unknown
        }
    }

    pub(crate) fn default_base_url(self) -> Option<&'static str> {
        Some(match self {
            Provider::OpenAi => DEFAULT_BASE_URL,
            Provider::DeepSeek => "https://api.deepseek.com",
            Provider::Zhipu => "https://open.bigmodel.cn/api/paas/v4",
            Provider::OpenRouter => "https://openrouter.ai/api/v1",
            Provider::Anthropic => "https://api.anthropic.com/v1",
            Provider::Unknown => return None,
        })
    }

    /// The first entry is the model chosen when switching to the provider.
    pub(crate) fn recommended_models(self) -> &'static [&'static str] {
        match self {
            Provider::OpenAi => &[
                "gpt-5.6-sol",
                "gpt-5.6-terra",
                "gpt-5.6-luna",
                "gpt-5.5",
                "gpt-5.4-mini",
                "gpt-5.4-nano",
            ],
            Provider::DeepSeek => &["deepseek-v4-flash", "deepseek-v4-pro"],
            Provider::Zhipu => &["glm-4.7", "glm-4.7-flash", "glm-4.5-air"],
            Provider::OpenRouter => &[
                "anthropic/claude-sonnet-4.6",
                "anthropic/claude-sonnet-4.5",
                "anthropic/claude-haiku-4.5",
            ],
            Provider::Anthropic => &["claude-opus-4-8", "claude-sonnet-5", "claude-haiku-4-5"],
            Provider::Unknown => &[],
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn providers_are_detected_from_the_host_only() {
        assert_eq!(
            Provider::detect("https://api.openai.com/v1"),
            Provider::OpenAi
        );
        assert_eq!(Provider::detect("eu.api.openai.com"), Provider::OpenAi);
        assert_eq!(
            Provider::detect("\n  https://api.deepseek.com  \nignored"),
            Provider::DeepSeek
        );
        assert_eq!(
            Provider::detect("https://open.bigmodel.cn/api/paas/v4"),
            Provider::Zhipu
        );
        assert_eq!(
            Provider::detect("https://openrouter.ai/api/v1"),
            Provider::OpenRouter
        );
        assert_eq!(
            Provider::detect("https://api.anthropic.com"),
            Provider::Anthropic
        );
        assert_eq!(
            Provider::detect("http://localhost:11434/v1"),
            Provider::Unknown
        );
        assert_eq!(
            Provider::detect("https://notopenai.com/v1"),
            Provider::Unknown
        );
        assert_eq!(Provider::detect(""), Provider::Unknown);
        assert_eq!(sanitize_base_url("\n \n a \n b"), "a");
        assert_eq!(KNOWN.len(), 5);
        assert_eq!(
            Provider::OpenAi.recommended_models()[..3],
            ["gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"]
        );
        assert!(Provider::Unknown.default_base_url().is_none());
    }
}
