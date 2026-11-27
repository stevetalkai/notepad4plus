// Metadata for the original document checker. The collector stays in the
// frontend; native code reports existence of each referenced path only and
// never returns file contents or a directory URL.
use super::{
    models::{LocalResourceRequest, LocalResourceResponse, LocalResourceResult},
    paths::error,
    references,
    state::document_path,
};
use crate::files::{FileError, FileSessions};
use std::{io::ErrorKind, path::Path};

pub(super) const MAX_REFERENCES: usize = 256;
const MAX_REFERENCE_LENGTH: usize = 8192;

pub(super) fn check(
    files: &FileSessions,
    request: &LocalResourceRequest,
) -> Result<LocalResourceResponse, FileError> {
    if request.request_id.is_empty()
        || request.references.len() > MAX_REFERENCES
        || request
            .references
            .iter()
            .any(|reference| reference.is_empty() || reference.len() > MAX_REFERENCE_LENGTH)
    {
        return Err(error("markdownPreviewUnavailable"));
    }
    let path = document_path(files, &request.document_id)?;
    let directory = path
        .parent()
        .ok_or_else(|| error("markdownPreviewUnavailable"))?;
    Ok(LocalResourceResponse {
        request_id: request.request_id.clone(),
        available: true,
        results: request
            .references
            .iter()
            .map(|reference| probe(reference, directory))
            .collect(),
    })
}

fn probe(reference: &str, directory: &Path) -> LocalResourceResult {
    let (status, code) = match references::local_path(reference, directory) {
        None => (None, Some("invalid")),
        Some(target) => match std::fs::metadata(target) {
            Ok(_) => (Some(200), None),
            Err(error) => match error.kind() {
                ErrorKind::PermissionDenied => (Some(403), None),
                ErrorKind::NotFound | ErrorKind::NotADirectory => (Some(404), None),
                _ => (None, Some("unavailable")),
            },
        },
    };
    LocalResourceResult {
        reference: reference.to_string(),
        status,
        code,
    }
}

#[cfg(test)]
mod tests {
    use super::probe;

    #[test]
    fn reports_existing_missing_and_invalid_references() {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir(root.path().join("images")).unwrap();
        std::fs::write(root.path().join("images/a b.png"), b"x").unwrap();
        assert_eq!(probe("images/a%20b.png#top", root.path()).status, Some(200));
        assert_eq!(probe("./images", root.path()).status, Some(200));
        assert_eq!(probe("images/missing.png", root.path()).status, Some(404));
        assert_eq!(probe("images/a b.png/child", root.path()).status, Some(404));
        let invalid = probe("a%00b.png", root.path());
        assert_eq!((invalid.status, invalid.code), (None, Some("invalid")));
    }
}
