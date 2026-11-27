use super::paths::{Identity, Node};
use cap_std::fs::Dir;
use std::{path::PathBuf, sync::Arc};

#[derive(Clone)]
pub struct SearchScope {
    pub workspace_id: String,
    pub directory_id: String,
    pub name: String,
    pub path: String,
    pub relative_root: PathBuf,
    pub root_path: PathBuf,
    pub root: Arc<Dir>,
    pub root_identity: Identity,
    pub node: Node,
}
