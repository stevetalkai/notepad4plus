use super::index_scan::included;
use notify::{event::ModifyKind, Event, EventKind};
use std::{
    collections::BTreeSet,
    path::{Path, PathBuf},
};

pub(super) fn structural(event: &Event) -> bool {
    event.need_rescan()
        || matches!(
            event.kind,
            EventKind::Create(_)
                | EventKind::Remove(_)
                | EventKind::Modify(ModifyKind::Name(_))
                | EventKind::Any
                | EventKind::Other
        )
}

#[derive(Default)]
pub(super) struct ChangeBatch {
    pub full_scan: bool,
    paths: BTreeSet<PathBuf>,
}

impl ChangeBatch {
    pub fn add(&mut self, root: &Path, event: Event) {
        if !structural(&event) {
            return;
        }
        if event.need_rescan() || matches!(event.kind, EventKind::Any | EventKind::Other) {
            self.full_scan = true;
            return;
        }
        for path in event.paths {
            let Ok(relative) = path.strip_prefix(root) else {
                continue;
            };
            if relative.as_os_str().is_empty() {
                self.full_scan = true;
            } else if super::paths::check_relative(relative).is_ok() && included(relative) {
                self.paths.insert(relative.into());
            }
        }
    }

    pub fn is_empty(&self) -> bool {
        !self.full_scan && self.paths.is_empty()
    }

    pub fn collapsed(&self) -> Vec<PathBuf> {
        let mut result: Vec<PathBuf> = Vec::new();
        for path in &self.paths {
            if !result.iter().any(|parent| path.starts_with(parent)) {
                result.push(path.clone());
            }
        }
        result
    }
}
