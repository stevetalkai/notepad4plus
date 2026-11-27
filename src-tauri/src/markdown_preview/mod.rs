//! Local Markdown images, based on fixed main MarkdownLocalImageReferences and
//! MarkdownPreviewAssetAccess. Paths stay native; every URL names one held file.
pub mod commands;
mod external;
mod image_copy;
mod localization;
mod models;
mod paths;
mod protocol;
mod references;
mod rendered_references;
mod resource_check;
mod state;

pub(crate) use localization::label as localized_label;
pub use protocol::protocol_response;
pub use references::{image_references_in, local_path};
pub use state::MarkdownPreviewState;

#[cfg(test)]
mod tests;
