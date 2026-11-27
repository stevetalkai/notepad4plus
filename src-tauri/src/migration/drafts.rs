// Main's open-tabs-session.json (OpenTabsSessionStore.swift):
// `{activeIndex, items:[{kind:"file"|"untitled", …}]}`. Only untitled drafts
// carry their text; file tabs hold macOS paths and bookmarks and are counted.
use super::report::MacDraft;
use crate::files::FileError;
use serde_json::Value;

#[derive(Debug)]
pub struct Session {
    pub drafts: Vec<MacDraft>,
    pub file_tabs: usize,
}

pub fn parse(bytes: &[u8]) -> Result<Session, FileError> {
    let value: Value = serde_json::from_slice(bytes)
        .map_err(|error| FileError::new("macImportSessionInvalid", error.to_string()))?;
    let items = value
        .as_object()
        .and_then(|object| object.get("items"))
        .and_then(Value::as_array)
        .ok_or_else(|| FileError::new("macImportSessionInvalid", "object with items required"))?;
    let mut session = Session {
        drafts: Vec::new(),
        file_tabs: 0,
    };
    for item in items {
        let text = |name: &str| item.get(name).and_then(Value::as_str);
        match text("kind") {
            Some("untitled") => {
                let Some(body) = text("text") else { continue };
                session.drafts.push(MacDraft {
                    title: text("title")
                        .filter(|title| !title.trim().is_empty())
                        .unwrap_or("Untitled")
                        .to_string(),
                    text: body.to_string(),
                    saved_text: text("savedText").unwrap_or_default().to_string(),
                    is_pinned: item
                        .get("isPinned")
                        .and_then(Value::as_bool)
                        .unwrap_or(false),
                });
            }
            Some("file") => session.file_tabs += 1,
            _ => {}
        }
    }
    Ok(session)
}
