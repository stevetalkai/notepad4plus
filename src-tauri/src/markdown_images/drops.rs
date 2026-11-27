// Fixed main openDroppedItems: when every dropped item is a supported image
// and the current Markdown file is saved, the originals are copied into its
// asset folder and inserted together; otherwise the items are opened. Paths
// stay native: the renderer receives only an id and the classification.
use super::{
    assets, error,
    models::{DroppedFiles, InsertResult},
};
use crate::files::FileError;
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    sync::Mutex,
};

struct Drop {
    id: String,
    paths: Vec<PathBuf>,
}

#[derive(Default)]
pub struct Drops(Mutex<Option<Drop>>);

impl Drops {
    pub fn receive(&self, paths: Vec<PathBuf>) -> Option<DroppedFiles> {
        let mut seen = HashSet::new();
        let paths: Vec<_> = paths
            .into_iter()
            .filter(|path| seen.insert(path.clone()))
            .collect();
        if paths.is_empty() {
            return None;
        }
        let images = paths
            .iter()
            .all(|path| assets::is_supported_name(path) && path.is_file());
        let drop = Drop {
            id: uuid::Uuid::new_v4().to_string(),
            paths,
        };
        let view = DroppedFiles {
            drop_id: drop.id.clone(),
            count: drop.paths.len(),
            images,
        };
        *self.0.lock().ok()? = Some(drop);
        Some(view)
    }

    pub(super) fn take(&self, id: &str) -> Result<Vec<PathBuf>, FileError> {
        let mut current = self
            .0
            .lock()
            .map_err(|_| error("markdownImageUnavailable"))?;
        match current.take() {
            Some(drop) if drop.id == id => Ok(drop.paths),
            other => {
                *current = other;
                Err(error("markdownImageChanged"))
            }
        }
    }
}

/// All items or none: a failure removes the copies this insertion created.
pub(super) fn insert(markdown: &Path, paths: &[PathBuf]) -> Result<InsertResult, FileError> {
    if paths.is_empty() || !paths.iter().all(|path| assets::is_supported_name(path)) {
        return Err(error("markdownImageUnsupported"));
    }
    let directory = assets::directory(markdown)?;
    let directory_name = assets::directory_name(markdown);
    let mut created = Vec::new();
    let mut lines = Vec::new();
    for path in paths {
        match assets::copy_new(&directory, path) {
            Ok(copied) => {
                if &copied != path {
                    created.push(copied.clone());
                }
                lines.push(assets::markdown_reference(&directory_name, &copied));
            }
            Err(failure) => {
                for path in created {
                    let _ = std::fs::remove_file(path);
                }
                return Err(failure);
            }
        }
    }
    Ok(InsertResult {
        markdown: lines.join("\n"),
        count: lines.len(),
        asset_directory_name: directory_name,
        width: None,
        height: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dropped_images_are_copied_together_and_ids_are_single_use() {
        let root = tempfile::tempdir().unwrap();
        let markdown = root.path().join("doc.md");
        let (first, second) = (root.path().join("a.png"), root.path().join("b c.gif"));
        std::fs::write(&first, b"a").unwrap();
        std::fs::write(&second, b"b").unwrap();
        let drops = Drops::default();
        let view = drops
            .receive(vec![first.clone(), second.clone(), first.clone()])
            .unwrap();
        assert_eq!((view.count, view.images), (2, true));
        let paths = drops.take(&view.drop_id).unwrap();
        assert_eq!(
            drops.take(&view.drop_id).unwrap_err().code,
            "markdownImageChanged"
        );
        let result = insert(&markdown, &paths).unwrap();
        assert_eq!(
            result.markdown,
            "![a](doc.assets/a.png)\n![b c](doc.assets/b%20c.gif)"
        );
        assert!(root.path().join("doc.assets/b c.gif").is_file());
        let text = root.path().join("notes.txt");
        std::fs::write(&text, b"t").unwrap();
        assert!(!drops.receive(vec![first, text]).unwrap().images);
    }
}
