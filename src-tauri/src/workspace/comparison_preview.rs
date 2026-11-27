use super::{commands::check_window, paths, session::Context, WorkspaceSessions};
use crate::files::{decode_file_bytes, FileError};
use cap_std::fs::Metadata;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{State, WebviewWindow};

// Fixed main TextDocument.swift:51-61 / WorkspaceFileIO.swift:35-37.
// SVG remains readable text. This is comparison-specific, not a new open rule.
const BINARY_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "bmp", "tiff", "tif", "webp", "ico", "icns", "pdf", "doc", "xls",
    "ppt", "docx", "xlsx", "pptx", "zip", "gz", "tar", "bz2", "7z", "rar", "dmg", "iso", "mp3",
    "mp4", "mov", "avi", "mkv", "wav", "aac", "flac", "exe", "dll", "dylib", "so", "o", "a",
    "class", "jar", "sqlite", "db", "woff", "woff2", "ttf", "otf", "eot",
];

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ComparisonRequest {
    workspace_id: String,
    baseline_node_id: String,
    node_id: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilePreview {
    name: String,
    path: String,
    text: String,
    encoding: String,
    bom: bool,
    version: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComparisonPreview {
    workspace_id: String,
    baseline_node_id: String,
    node_id: String,
    left: FilePreview,
    right: FilePreview,
}

fn version(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn require_node(context: &Context) -> Result<(), FileError> {
    // On case-insensitive volumes an obsolete spelling can still stat/open the
    // same inode after a case-only rename. Resolve the actual component names.
    if paths::file_node(&context.root, &context.node.relative)? != context.node {
        return Err(paths::changed());
    }
    Ok(())
}

fn read_preview(context: &Context) -> Result<(FilePreview, Metadata), FileError> {
    paths::root_is_current(&context.path, context.identity)?;
    require_node(context)?;
    let stamp = paths::file_stamp(&context.root, &context.node)?;
    let extension = context
        .node
        .relative
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase();
    if BINARY_EXTENSIONS.contains(&extension.as_str()) {
        return Err(FileError::new(
            "binary",
            context.node.relative.to_string_lossy(),
        ));
    }
    let bytes = paths::read_file(&context.root, &context.node)?;
    let decoded = decode_file_bytes(&bytes, None)?;
    let version = version(&bytes);
    let path = context.path.join(&context.node.relative);
    if !paths::same_contents_metadata(&stamp, &paths::file_stamp(&context.root, &context.node)?) {
        return Err(paths::changed());
    }
    Ok((
        FilePreview {
            name: path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            path: path.to_string_lossy().into_owned(),
            text: decoded.text,
            encoding: decoded.encoding,
            bom: decoded.bom,
            version,
        },
        stamp,
    ))
}

fn verify_version(context: &Context, expected: &str) -> Result<(), FileError> {
    // The first file can change while the second file is read. Verify complete
    // raw-byte hashes, not just tree inode identity. Each re-read is released
    // before the other begins; no four simultaneous 64 MiB raw buffers.
    let bytes = paths::read_file(&context.root, &context.node)?;
    if version(&bytes) != expected {
        return Err(paths::changed());
    }
    Ok(())
}

impl WorkspaceSessions {
    pub(super) fn preview_comparison(
        &self,
        request: &ComparisonRequest,
    ) -> Result<ComparisonPreview, FileError> {
        self.preview_comparison_before_result(request, || {})
    }

    fn preview_comparison_before_result(
        &self,
        request: &ComparisonRequest,
        before_result: impl FnOnce(),
    ) -> Result<ComparisonPreview, FileError> {
        self.preview_comparison_with_hooks(request, || {}, before_result)
    }

    fn preview_comparison_with_hooks(
        &self,
        request: &ComparisonRequest,
        between_reads: impl FnOnce(),
        before_result: impl FnOnce(),
    ) -> Result<ComparisonPreview, FileError> {
        if request.baseline_node_id == request.node_id {
            return Err(FileError::new(
                "workspaceNode",
                "two different file nodes required",
            ));
        }
        let left_context = self.context(&request.workspace_id, &request.baseline_node_id, false)?;
        let right_context = self.context(&request.workspace_id, &request.node_id, false)?;
        let (left, left_stamp) = read_preview(&left_context)?;
        between_reads();
        let (right, right_stamp) = read_preview(&right_context)?;
        before_result();
        {
            let mut session = self.lock()?;
            Self::current(&mut session, &left_context)?;
            Self::current(&mut session, &right_context)?;
            paths::root_is_current(&left_context.path, left_context.identity)?;
        }
        verify_version(&left_context, &left.version)?;
        verify_version(&right_context, &right.version)?;
        let mut session = self.lock()?;
        Self::current(&mut session, &left_context)?;
        Self::current(&mut session, &right_context)?;
        paths::root_is_current(&left_context.path, left_context.identity)?;
        for (context, stamp) in [(&left_context, &left_stamp), (&right_context, &right_stamp)] {
            require_node(context)?;
            if !paths::same_contents_metadata(
                stamp,
                &paths::file_stamp(&context.root, &context.node)?,
            ) {
                return Err(paths::changed());
            }
        }
        Ok(ComparisonPreview {
            workspace_id: request.workspace_id.clone(),
            baseline_node_id: request.baseline_node_id.clone(),
            node_id: request.node_id.clone(),
            left,
            right,
        })
    }
}

#[tauri::command(async)]
pub fn preview_workspace_comparison(
    window: WebviewWindow,
    state: State<'_, WorkspaceSessions>,
    request: ComparisonRequest,
) -> Result<ComparisonPreview, FileError> {
    check_window(&window)?;
    state.preview_comparison(&request)
}

#[cfg(test)]
#[path = "comparison_preview_tests.rs"]
mod tests;
