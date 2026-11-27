use super::{
    annotation_models::{
        AnnotationBinding, AnnotationClearRequest, AnnotationFile, AnnotationSnapshot,
        AnnotationWriteRequest, MarkerLine,
    },
    paths,
    session::{Session, Workspace},
    WorkspaceSessions,
};
use crate::files::{opened, DocumentFile, FileError, FileRecord, FileSessions};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
};

fn workspace<'a>(session: &'a mut Session, id: &str) -> Result<&'a mut Workspace, FileError> {
    let root = session
        .workspace
        .as_mut()
        .filter(|root| root.info.id == id)
        .ok_or_else(paths::changed)?;
    paths::root_is_current(&root.path, root.identity)?;
    Ok(root)
}

fn within(root: &Path, path: &Path) -> Option<PathBuf> {
    let relative = path.strip_prefix(root).ok()?;
    if relative.as_os_str().is_empty() || paths::check_relative(relative).is_err() {
        return None;
    }
    Some(relative.to_owned())
}

fn binding(root: &mut Workspace, path: &Path, document_id: Option<&str>) -> String {
    let id = root
        .annotation_paths
        .entry(path.into())
        .or_insert_with(|| uuid::Uuid::new_v4().to_string())
        .clone();
    let value = root
        .annotation_bindings
        .entry(id.clone())
        .or_insert_with(|| AnnotationBinding {
            path: path.into(),
            document_id: None,
        });
    // Keep the original document association when Save As has already changed its native path.
    if let Some(document_id) = document_id {
        value.document_id = Some(document_id.into());
    }
    id
}

fn snapshot(
    session: &mut Session,
    id: &str,
    documents: &HashMap<String, FileRecord>,
) -> Result<AnnotationSnapshot, FileError> {
    let root_path = workspace(session, id)?.path.clone();
    let mut paths = session.annotations.paths(&root_path);
    paths.extend(
        documents
            .values()
            .filter(|file| within(&root_path, &file.path).is_some())
            .map(|file| file.path.clone()),
    );
    let mut files = Vec::new();
    for path in paths {
        let Some(relative) = within(&root_path, &path) else {
            continue;
        };
        let document = documents.iter().find(|(_, record)| record.path == path);
        let document_id = document.map(|(id, _)| id.as_str());
        let record_id = binding(session.workspace.as_mut().unwrap(), &path, document_id);
        let (bookmarks, markers) = session.annotations.get(&root_path, &path);
        files.push(AnnotationFile {
            record_id,
            document_id: document_id.map(str::to_owned),
            version: document.map(|(_, record)| record.version.clone()),
            name: path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default(),
            path: path.to_string_lossy().into_owned(),
            relative_path: relative.to_string_lossy().into_owned(),
            bookmarks,
            markers: markers.iter().map(MarkerLine::from).collect(),
        });
    }
    Ok(AnnotationSnapshot {
        workspace_id: id.into(),
        root_path: root_path.to_string_lossy().into_owned(),
        revision: session.annotations.revision,
        files,
        warnings: session.annotations.warnings(),
    })
}

fn check_revision(session: &Session, revision: u64) -> Result<(), FileError> {
    if session.annotations.revision != revision {
        return Err(FileError::new(
            "workspaceAnnotationsChanged",
            "annotation revision changed",
        ));
    }
    Ok(())
}

impl WorkspaceSessions {
    pub(super) fn read_annotations(
        &self,
        documents: &FileSessions,
        workspace_id: &str,
    ) -> Result<AnnotationSnapshot, FileError> {
        let mut session = self.lock()?;
        let documents = documents
            .0
            .lock()
            .map_err(|_| FileError::new("state", "file state unavailable"))?;
        snapshot(&mut session, workspace_id, &documents)
    }

    pub(super) fn write_annotations(
        &self,
        documents: &FileSessions,
        request: AnnotationWriteRequest,
        move_path: bool,
    ) -> Result<AnnotationSnapshot, FileError> {
        let mut session = self.lock()?;
        let root = workspace(&mut session, &request.workspace_id)?;
        let source = root
            .annotation_bindings
            .get(&request.record_id)
            .filter(|record| record.document_id.as_deref() == Some(&request.document_id))
            .cloned()
            .ok_or_else(|| {
                FileError::new(
                    "workspaceAnnotationMissing",
                    "registered annotation binding required",
                )
            })?;
        let root_path = root.path.clone();
        check_revision(&session, request.revision)?;
        let records = documents
            .0
            .lock()
            .map_err(|_| FileError::new("state", "file state unavailable"))?;
        let document = records
            .get(&request.document_id)
            .ok_or_else(|| FileError::new("notFound", "registered document required"))?;
        if document.version != request.version {
            return Err(FileError::new("externalChange", "document version changed"));
        }
        let changed_path = document.path != source.path;
        if changed_path != move_path {
            return Err(FileError::new(
                "workspaceAnnotationsChanged",
                "annotation path binding changed",
            ));
        }
        let destination = within(&root_path, &document.path).map(|_| document.path.as_path());
        if !move_path && destination.is_none() {
            return Err(FileError::new(
                "workspacePath",
                "document is outside selected root",
            ));
        }
        let markers = request.markers.into_iter().map(Into::into).collect();
        session.annotations.write(
            &root_path,
            move_path.then_some(source.path.as_path()),
            destination,
            request.bookmarks,
            markers,
        );
        if move_path {
            session
                .workspace
                .as_mut()
                .unwrap()
                .annotation_bindings
                .get_mut(&request.record_id)
                .unwrap()
                .document_id = None;
        }
        snapshot(&mut session, &request.workspace_id, &records)
    }

    pub(super) fn clear_annotation_bookmarks(
        &self,
        documents: &FileSessions,
        request: AnnotationClearRequest,
    ) -> Result<AnnotationSnapshot, FileError> {
        let mut session = self.lock()?;
        let root_path = workspace(&mut session, &request.workspace_id)?.path.clone();
        check_revision(&session, request.revision)?;
        let records = documents
            .0
            .lock()
            .map_err(|_| FileError::new("state", "file state unavailable"))?;
        session.annotations.clear_bookmarks(&root_path);
        snapshot(&mut session, &request.workspace_id, &records)
    }

    pub(super) fn retry_annotation_persistence(
        &self,
        documents: &FileSessions,
        request: AnnotationClearRequest,
    ) -> Result<AnnotationSnapshot, FileError> {
        let mut session = self.lock()?;
        workspace(&mut session, &request.workspace_id)?;
        check_revision(&session, request.revision)?;
        let records = documents
            .0
            .lock()
            .map_err(|_| FileError::new("state", "file state unavailable"))?;
        session.annotations.retry_persistence();
        snapshot(&mut session, &request.workspace_id, &records)
    }

    pub(super) fn open_annotation(
        &self,
        documents: &FileSessions,
        workspace_id: &str,
        record_id: &str,
    ) -> Result<DocumentFile, FileError> {
        self.open_annotation_before_register(documents, workspace_id, record_id, || {})
    }

    pub(super) fn open_annotation_before_register(
        &self,
        documents: &FileSessions,
        workspace_id: &str,
        record_id: &str,
        before_register: impl FnOnce(),
    ) -> Result<DocumentFile, FileError> {
        let (root_path, root, identity, bound) = {
            let mut session = self.lock()?;
            let root = workspace(&mut session, workspace_id)?;
            let bound = root
                .annotation_bindings
                .get(record_id)
                .cloned()
                .ok_or_else(|| {
                    FileError::new(
                        "workspaceAnnotationMissing",
                        "registered annotation binding required",
                    )
                })?;
            (root.path.clone(), root.root.clone(), root.identity, bound)
        };
        let relative = within(&root_path, &bound.path).ok_or_else(|| {
            FileError::new("workspacePath", "annotation is outside selected root")
        })?;
        let node = paths::file_node(&root, &relative)?;
        let bytes = paths::read_file(&root, &node)?;
        paths::root_is_current(&root_path, identity)?;
        before_register();
        let mut session = self.lock()?;
        let current = workspace(&mut session, workspace_id)?;
        if current
            .annotation_bindings
            .get(record_id)
            .is_none_or(|value| value.path != bound.path)
        {
            return Err(paths::changed());
        }
        // Root switching is excluded while registration takes the file-state lock.
        opened::register_bytes(documents, bound.path, &bytes)
    }
}
