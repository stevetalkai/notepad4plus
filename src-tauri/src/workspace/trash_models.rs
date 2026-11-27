use super::{
    paths::{Identity, Node},
    tree::WorkspaceEntry,
};
use crate::files::{FileError, FileRecord};
use cap_std::fs::{Dir, Metadata};
use serde::Serialize;
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::Arc,
    time::{Duration, Instant},
};

pub(super) const PREPARATION_LIFETIME: Duration = Duration::from_secs(300);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashDocument {
    pub id: String,
    pub path: String,
    pub name: String,
    pub version: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashPreparation {
    pub workspace_id: String,
    pub node_id: String,
    pub operation_id: String,
    pub entry: WorkspaceEntry,
    pub documents: Vec<TrashDocument>,
    pub affected_document_ids: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashResult {
    pub workspace_id: String,
    pub node_id: String,
    pub entry: WorkspaceEntry,
    pub affected_document_ids: Vec<String>,
    pub trashed: bool,
    pub confirmed: bool,
    pub warning: Option<FileError>,
}

// One plan per application, retained across root changes. Failed/expired plans keep
// only the captured records until cancel can restore models that remain on screen.
pub(super) struct TrashPlan {
    pub workspace_id: String,
    pub node_id: String,
    pub operation_id: String,
    pub root_path: PathBuf,
    pub root: Arc<Dir>,
    pub root_identity: Identity,
    pub node: Node,
    pub parent_node: Node,
    pub before: Metadata,
    pub entry: WorkspaceEntry,
    pub records: HashMap<String, FileRecord>,
    pub prepared_at: Instant,
    pub consumed: bool,
    pub moved: bool,
}

impl TrashPlan {
    pub fn matches(&self, workspace: &str, node: &str, operation: &str) -> bool {
        self.workspace_id == workspace && self.node_id == node && self.operation_id == operation
    }

    pub fn affected_ids(&self) -> Vec<String> {
        let mut ids: Vec<_> = self.records.keys().cloned().collect();
        ids.sort();
        ids
    }
}
