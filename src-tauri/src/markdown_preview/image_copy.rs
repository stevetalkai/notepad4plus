// Limits from fixed main MarkdownPreviewImageLoader.swift: 20 MiB encoded
// bytes, 40 million pixels and a 20 second explicit remote request.
use super::paths::error;
use crate::files::FileError;
use base64::Engine;
use image::{ImageReader, Limits, RgbaImage};
use reqwest::{redirect::Policy, Client, Url};
use std::{io::Cursor, time::Duration};

pub(super) const MAX_BYTES: usize = 20 * 1024 * 1024;
const MAX_PIXELS: u64 = 40_000_000;
const MAX_DATA_URL: usize = MAX_BYTES * 4 / 3 + 1024;
const REMOTE_TIMEOUT: Duration = Duration::from_secs(20);

fn failed() -> FileError {
    error("markdownPreviewUnavailable")
}

/// A rendered image source that copy may load without a document directory.
pub(super) fn public_url(rendered: &str) -> Option<String> {
    let value = rendered.trim();
    if value.len() >= 11 && value[..11].eq_ignore_ascii_case("data:image/") {
        return (value.len() <= MAX_DATA_URL).then(|| value.to_string());
    }
    let url = Url::parse(value).ok()?;
    (matches!(url.scheme(), "http" | "https")
        && url.host_str().is_some_and(|host| !host.is_empty()))
    .then(|| url.to_string())
}

pub(super) fn data_image(value: &str) -> Result<Vec<u8>, FileError> {
    if value.len() > MAX_DATA_URL {
        return Err(failed());
    }
    let (header, body) = value.split_once(',').ok_or_else(failed)?;
    let header = header.to_ascii_lowercase();
    if !header.starts_with("data:image/") || !header.ends_with(";base64") {
        return Err(failed());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(body.trim())
        .map_err(|_| failed())?;
    if bytes.len() > MAX_BYTES {
        return Err(failed());
    }
    Ok(bytes)
}

// Explicit copy request only. A fresh client has no cookie or credential store.
pub(super) async fn fetch(url: &str) -> Result<Vec<u8>, FileError> {
    let url = Url::parse(url).map_err(|_| failed())?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(failed());
    }
    let request = async {
        let client = Client::builder()
            .timeout(REMOTE_TIMEOUT)
            .redirect(Policy::custom(|attempt| {
                if !matches!(attempt.url().scheme(), "http" | "https")
                    || attempt.previous().len() >= 10
                {
                    attempt.error("invalid image redirect")
                } else {
                    attempt.follow()
                }
            }))
            .build()
            .map_err(|_| failed())?;
        let mut response = client.get(url).send().await.map_err(|_| failed())?;
        if !response.status().is_success()
            || response
                .content_length()
                .is_some_and(|length| length > MAX_BYTES as u64)
        {
            return Err(failed());
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| failed())? {
            if bytes.len() + chunk.len() > MAX_BYTES {
                return Err(failed());
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    };
    tokio::time::timeout(REMOTE_TIMEOUT, request)
        .await
        .map_err(|_| failed())?
}

pub(super) fn decode(bytes: &[u8]) -> Result<RgbaImage, FileError> {
    if bytes.is_empty() || bytes.len() > MAX_BYTES {
        return Err(failed());
    }
    let reader = || {
        let mut reader = ImageReader::new(Cursor::new(bytes))
            .with_guessed_format()
            .map_err(|_| failed())?;
        let mut limits = Limits::default();
        limits.max_alloc = Some(MAX_PIXELS * 4 * 2);
        reader.limits(limits);
        Ok::<_, FileError>(reader)
    };
    let (width, height) = reader()?.into_dimensions().map_err(|_| failed())?;
    if width == 0 || height == 0 || u64::from(width) * u64::from(height) > MAX_PIXELS {
        return Err(failed());
    }
    let image = reader()?.decode().map_err(|_| failed())?.into_rgba8();
    if image.dimensions() != (width, height) {
        return Err(failed());
    }
    Ok(image)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG_1X1: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

    #[test]
    fn accepts_only_public_rendered_sources() {
        assert_eq!(
            public_url(" https://example.com/a b.png ").as_deref(),
            Some("https://example.com/a%20b.png")
        );
        assert!(public_url(PNG_1X1).is_some());
        for value in [
            "images/a.png",
            "/tmp/a.png",
            "file:///tmp/a.png",
            "javascript:alert(1)",
            "blob:x",
            "https://",
        ] {
            assert!(public_url(value).is_none(), "{value}");
        }
    }

    #[test]
    fn decodes_data_images_within_limits() {
        let image = decode(&data_image(PNG_1X1).unwrap()).unwrap();
        assert_eq!(image.dimensions(), (1, 1));
        assert!(data_image("data:text/plain;base64,aGk=").is_err());
        assert!(data_image("data:image/png,raw").is_err());
        assert!(decode(b"not an image").is_err());
    }
}
