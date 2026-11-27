use super::{
    paths::{reject_link, Identity, Node},
    sorting,
};
use crate::files::FileError;
use cap_std::fs::Dir;
use serde::Serialize;

pub(super) const PAGE_SIZE: usize = 200;
const EXCLUDED_DIRECTORIES: &[&str] = &[
    ".git",
    ".svn",
    ".hg",
    "node_modules",
    ".build",
    "build",
    "DerivedData",
    "__pycache__",
    ".idea",
    ".vscode",
    "Pods",
    "dist",
    ".next",
    ".nuxt",
];

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceEntry {
    pub id: String,
    pub name: String,
    pub path: String,
    pub is_directory: bool,
}

pub(super) struct ListedNode {
    pub name: String,
    pub node: Node,
}

pub(super) fn page_count(count: usize) -> Result<usize, FileError> {
    count
        .max(PAGE_SIZE)
        .checked_add(PAGE_SIZE - 1)
        .map(|count| count / PAGE_SIZE * PAGE_SIZE)
        .ok_or_else(|| FileError::new("workspacePage", "visible count overflow"))
}

pub(super) fn excluded(name: &str, is_directory: bool) -> bool {
    (name.starts_with('.') && name != ".env")
        || (is_directory && EXCLUDED_DIRECTORIES.contains(&name))
}

pub(super) fn list(
    directory: &Dir,
    parent: &Node,
    locale: Option<&str>,
) -> Result<Vec<ListedNode>, FileError> {
    let collator = sorting::collator(locale)?;
    let mut entries = Vec::new();
    for entry in directory.entries()? {
        let entry = entry?;
        let name = entry.file_name();
        let display_name = name.to_string_lossy().into_owned();
        if display_name.starts_with('.') && display_name != ".env" {
            continue;
        }
        let metadata = directory.symlink_metadata(&name)?;
        if reject_link(&metadata).is_err() {
            continue;
        }
        let is_directory = metadata.is_dir();
        // Device nodes, sockets and FIFOs cannot be opened as ordinary text files.
        if (!is_directory && !metadata.is_file()) || excluded(&display_name, is_directory) {
            continue;
        }
        let mut chain = parent.chain.clone();
        chain.push((name.clone(), Identity::of(&metadata)));
        entries.push(ListedNode {
            name: display_name,
            node: Node {
                relative: parent.relative.join(name),
                chain,
                is_directory,
            },
        });
    }
    entries.sort_by(|left, right| {
        right
            .node
            .is_directory
            .cmp(&left.node.is_directory)
            .then_with(|| sorting::compare_names(&collator, &left.name, &right.name))
            .then_with(|| left.node.relative.cmp(&right.node.relative))
    });
    Ok(entries)
}
