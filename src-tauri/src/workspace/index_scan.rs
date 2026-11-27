use super::{
    paths::{self, Identity, Node},
    tree,
};
use crate::files::FileError;
use cap_fs_ext::DirExt;
use cap_std::fs::{Dir, ReadDir};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};

#[derive(Clone)]
pub struct IndexRoot {
    pub id: String,
    pub path: PathBuf,
    pub directory: Arc<Dir>,
    pub identity: Identity,
}

pub(super) struct ScanResult {
    pub files: Vec<PathBuf>,
    pub warning: Option<FileError>,
}

struct Frame {
    directory: Dir,
    node: Node,
    entries: ReadDir,
}

pub(super) fn scan(
    root: &IndexRoot,
    node: &Node,
    limit: usize,
    cancelled: impl Fn() -> bool,
) -> Result<ScanResult, FileError> {
    paths::root_is_current(&root.path, root.identity)?;
    if !node.is_directory {
        let verified = paths::file_node(&root.directory, &node.relative)?;
        return Ok(ScanResult {
            files: vec![verified.relative],
            warning: None,
        });
    }
    let directory = paths::open_directory(&root.directory, node)?;
    let entries = directory.entries()?;
    let mut stack = vec![Frame {
        directory,
        node: node.clone(),
        entries,
    }];
    let mut files = Vec::new();
    let mut warning = None;
    while let Some(frame) = stack.last_mut() {
        if cancelled() {
            return Err(paths::changed());
        }
        let Some(entry) = frame.entries.next() else {
            stack.pop();
            continue;
        };
        let directory = &frame.directory;
        let parent = &frame.node;
        let next = (|| -> Result<Option<Frame>, FileError> {
            let name = entry?.file_name();
            let metadata = directory.symlink_metadata(&name)?;
            if paths::reject_link(&metadata).is_err() {
                return Ok(None);
            }
            let is_directory = metadata.is_dir();
            if (!is_directory && !metadata.is_file())
                || tree::excluded(&name.to_string_lossy(), is_directory)
            {
                return Ok(None);
            }
            let mut chain = parent.chain.clone();
            let identity = Identity::of(&metadata);
            chain.push((name.clone(), identity));
            let relative = parent.relative.join(&name);
            if is_directory {
                let next = directory.open_dir_nofollow(&name)?;
                let opened = next.dir_metadata()?;
                paths::reject_link(&opened)?;
                if Identity::of(&opened) != identity {
                    return Err(paths::changed());
                }
                let entries = next.entries()?;
                return Ok(Some(Frame {
                    directory: next,
                    node: Node {
                        relative,
                        chain,
                        is_directory: true,
                    },
                    entries,
                }));
            } else {
                files.push(relative);
            }
            Ok(None)
        })();
        match next {
            Ok(Some(frame)) => stack.push(frame),
            Ok(None) => {}
            Err(error) => warning = Some(FileError::new("workspaceIndexRead", error.detail)),
        }
        if files.len() >= limit {
            break;
        }
    }
    paths::root_is_current(&root.path, root.identity)?;
    files.sort();
    Ok(ScanResult { files, warning })
}

pub(super) fn included(relative: &Path) -> bool {
    let components: Vec<_> = relative.components().collect();
    components.iter().enumerate().all(|(index, part)| {
        let name = part.as_os_str().to_string_lossy();
        !tree::excluded(&name, index + 1 < components.len())
    })
}

pub(super) fn root_node() -> Node {
    Node {
        relative: PathBuf::new(),
        chain: vec![],
        is_directory: true,
    }
}
