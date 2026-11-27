// Source: fixed main de52d696, WorkspaceDirectoryScanner.swift.
// This scanner is independent of the visible tree and the 50,000-file index.
use super::{
    paths::{self, Identity, Node},
    search_filter::SearchFilter,
    search_read::verify_scope,
    search_scope::SearchScope,
};
use crate::files::FileError;
use cap_fs_ext::DirExt;
use cap_std::fs::{Dir, ReadDir};
use std::{
    collections::HashSet,
    path::PathBuf,
    sync::atomic::{AtomicBool, Ordering},
};

#[derive(Clone, Debug)]
pub(super) struct ScanOptions {
    pub include_hidden_files: bool,
    pub excluded_directories: HashSet<String>,
}

impl Default for ScanOptions {
    fn default() -> Self {
        Self {
            include_hidden_files: false,
            excluded_directories: [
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
            ]
            .into_iter()
            .map(str::to_owned)
            .collect(),
        }
    }
}

#[derive(Debug)]
pub(super) struct Skipped {
    pub path: PathBuf,
    pub size_bytes: u64,
    pub limit_bytes: u64,
    pub error: FileError,
}

#[derive(Debug)]
pub(super) enum ScanStep {
    File(Node),
    Skipped(Skipped),
    Finished,
    Cancelled,
}

struct Frame {
    directory: Dir,
    node: Node,
    entries: ReadDir,
}

pub(super) struct SearchScanner {
    scope: SearchScope,
    options: ScanOptions,
    filter: SearchFilter,
    stack: Vec<Frame>,
    finished: bool,
    cancelled: bool,
}

impl SearchScanner {
    pub(super) fn new(
        scope: SearchScope,
        options: ScanOptions,
        filter: SearchFilter,
    ) -> Result<Self, FileError> {
        verify_scope(&scope)?;
        let directory = paths::open_directory(&scope.root, &scope.node)?;
        let entries = directory.entries()?;
        let frame = Frame {
            directory,
            node: scope.node.clone(),
            entries,
        };
        Ok(Self {
            scope,
            options,
            filter,
            stack: vec![frame],
            finished: false,
            cancelled: false,
        })
    }

    pub(super) fn next(&mut self, cancel: &AtomicBool) -> ScanStep {
        if self.cancelled || cancel.load(Ordering::Acquire) {
            self.cancelled = true;
            self.stack.clear();
            return ScanStep::Cancelled;
        }
        if self.finished {
            return ScanStep::Finished;
        }
        if let Err(error) = verify_scope(&self.scope) {
            self.finished = true;
            self.stack.clear();
            return skipped(self.scope.relative_root.clone(), error);
        }
        loop {
            if cancel.load(Ordering::Acquire) {
                self.cancelled = true;
                self.stack.clear();
                return ScanStep::Cancelled;
            }
            let Some(frame) = self.stack.last_mut() else {
                self.finished = true;
                return ScanStep::Finished;
            };
            // Retained handles may outlive a parent rename; reject stale paths
            // before taking another entry from an already opened directory.
            if let Err(error) = paths::open_directory(&self.scope.root, &frame.node) {
                let relative = frame.node.relative.clone();
                self.stack.pop();
                return skipped(relative, error);
            }
            let Some(entry) = frame.entries.next() else {
                self.stack.pop();
                continue;
            };
            let entry = match entry {
                Ok(entry) => entry,
                Err(error) => return skipped(frame.node.relative.clone(), error.into()),
            };
            let name = entry.file_name();
            let name_text = name.to_string_lossy();
            if !self.options.include_hidden_files
                && name_text.starts_with('.')
                && name_text != ".env"
            {
                continue;
            }
            let relative = frame.node.relative.join(&name);
            let metadata = match frame.directory.symlink_metadata(&name) {
                Ok(metadata) => metadata,
                Err(error) => return skipped(relative, error.into()),
            };
            if let Err(error) = paths::reject_link(&metadata) {
                return skipped(relative, error);
            }
            if !metadata.is_dir() && !metadata.is_file() {
                continue;
            }
            let identity = Identity::of(&metadata);
            let mut chain = frame.node.chain.clone();
            chain.push((name.clone(), identity));
            let node = Node {
                relative: relative.clone(),
                chain,
                is_directory: metadata.is_dir(),
            };
            if metadata.is_dir() {
                if self
                    .options
                    .excluded_directories
                    .contains(name_text.as_ref())
                {
                    continue;
                }
                let next = (|| -> Result<Frame, FileError> {
                    let directory = frame.directory.open_dir_nofollow(&name)?;
                    let opened = directory.dir_metadata()?;
                    paths::reject_link(&opened)?;
                    if !opened.is_dir() || Identity::of(&opened) != identity {
                        return Err(paths::changed());
                    }
                    let entries = directory.entries()?;
                    Ok(Frame {
                        directory,
                        node,
                        entries,
                    })
                })();
                match next {
                    Ok(frame) => self.stack.push(frame),
                    Err(error) => return skipped(relative, error),
                }
            } else {
                let scoped = match relative.strip_prefix(&self.scope.relative_root) {
                    Ok(scoped) => scoped,
                    Err(_) => return skipped(relative, paths::changed()),
                };
                match self.filter.matches(scoped, &name_text, cancel) {
                    Ok(false) => continue,
                    Ok(true) => {}
                    Err(error) if error.code == "workspaceSearchCancelled" => {
                        self.cancelled = true;
                        self.stack.clear();
                        return ScanStep::Cancelled;
                    }
                    Err(error) => return skipped(relative, error),
                }
                if cancel.load(Ordering::Acquire) {
                    self.cancelled = true;
                    self.stack.clear();
                    return ScanStep::Cancelled;
                }
                let verified = verify_scope(&self.scope)
                    .and_then(|_| paths::file_node(&self.scope.root, &node.relative));
                return match verified {
                    Ok(current) if current == node => ScanStep::File(node),
                    Ok(_) => skipped(relative, paths::changed()),
                    Err(error) => skipped(relative, error),
                };
            }
        }
    }
}

fn skipped(path: PathBuf, error: FileError) -> ScanStep {
    ScanStep::Skipped(Skipped {
        path,
        size_bytes: 0,
        limit_bytes: 0,
        error,
    })
}
