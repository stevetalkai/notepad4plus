// Source: fixed main de52d696, WorkspaceTargetFilter.swift.
// All three restrictions are conjunctive; filename keywords are alternatives.
use super::{
    search_read::cancelled,
    search_regex::{escape_literal, IcuRegex},
    search_whitespace::trim_search_text,
};
use crate::files::FileError;
use icu_casemap::CaseMapper;
use icu_normalizer::{ComposingNormalizer, DecomposingNormalizer};
use std::{
    collections::HashSet,
    path::{Component, Path},
    sync::atomic::AtomicBool,
};

pub struct SearchFilter {
    extensions: HashSet<String>,
    glob: Option<IcuRegex>,
    path_pattern: bool,
    keywords: Vec<String>,
    marks: Option<IcuRegex>,
}

impl SearchFilter {
    pub fn new(
        selected_extensions: &[String],
        glob_pattern: &str,
        file_name_keywords: &str,
    ) -> Result<Self, FileError> {
        let pattern = trim_search_text(glob_pattern);
        let glob = if pattern.is_empty() {
            None
        } else {
            let pattern = glob_regex(pattern)
                .ok_or_else(|| FileError::new("workspaceSearchGlob", "invalid glob pattern"))?;
            Some(
                IcuRegex::compile_filter(&pattern, true)
                    .map_err(|error| FileError::new("workspaceSearchGlob", error.detail))?,
            )
        };
        let mut keywords: Vec<String> = file_name_keywords
            .split([';', '；'])
            .map(trim_search_text)
            .filter(|item| !item.is_empty())
            .map(str::to_owned)
            .collect();
        let mut marks = if keywords.is_empty() {
            None
        } else {
            Some(IcuRegex::compile(r"\p{M}+", true)?)
        };
        if let Some(marks) = &mut marks {
            let cancel = AtomicBool::new(false);
            for keyword in &mut keywords {
                *keyword = fold_filename(keyword, marks, &cancel)?;
            }
        }
        Ok(Self {
            // Extension buttons use lower-case keys in main; normalize incoming keys too.
            extensions: selected_extensions
                .iter()
                .map(|item| item.to_lowercase())
                .collect(),
            glob,
            path_pattern: pattern.contains('/') || pattern.contains("**"),
            keywords,
            marks,
        })
    }

    pub fn matches(
        &mut self,
        scope_relative: &Path,
        file_name: &str,
        cancel: &AtomicBool,
    ) -> Result<bool, FileError> {
        cancelled(cancel)?;
        let extension = scope_relative
            .extension()
            .unwrap_or_default()
            .to_string_lossy()
            .to_lowercase();
        if !self.extensions.is_empty() && !self.extensions.contains(&extension) {
            return Ok(false);
        }
        if let Some(glob) = &mut self.glob {
            let relative;
            let subject = if self.path_pattern {
                relative = scope_relative
                    .components()
                    .filter_map(|part| match part {
                        Component::Normal(name) => Some(name.to_string_lossy()),
                        _ => None,
                    })
                    .collect::<Vec<_>>()
                    .join("/");
                relative.as_str()
            } else {
                file_name
            };
            // main's anchored glob uses NSRegularExpression's default flags:
            // '$' can match before a final newline, but '^' cannot start on a
            // later line. Preserve that behavior for unusual filename bytes.
            if glob.find_all(subject, cancel)?.is_empty() {
                return Ok(false);
            }
        }
        if let Some(marks) = &mut self.marks {
            let folded = fold_filename(file_name, marks, cancel)?;
            return Ok(self.keywords.iter().any(|keyword| folded.contains(keyword)));
        }
        Ok(true)
    }
}

fn fold_filename(
    text: &str,
    marks: &mut IcuRegex,
    cancel: &AtomicBool,
) -> Result<String, FileError> {
    let decomposed = DecomposingNormalizer::new_nfd().normalize(text);
    let units: Vec<u16> = decomposed.encode_utf16().collect();
    let ranges = marks.find_all(&decomposed, cancel)?;
    let mut stripped = Vec::with_capacity(units.len());
    let mut previous = 0;
    for (start, end) in ranges {
        stripped.extend_from_slice(&units[previous..start]);
        previous = end;
    }
    stripped.extend_from_slice(&units[previous..]);
    let plain = String::from_utf16(&stripped)
        .map_err(|_| FileError::new("workspaceSearchUnicode", "invalid folded filename"))?;
    let folded = CaseMapper::new().fold_string(&plain);
    Ok(ComposingNormalizer::new_nfc()
        .normalize(&folded)
        .into_owned())
}

pub(super) fn glob_regex(pattern: &str) -> Option<String> {
    let mut characters = pattern.chars().peekable();
    let mut regex = String::from("^");
    while let Some(character) = characters.next() {
        match character {
            '*' if characters.peek() == Some(&'*') => {
                characters.next();
                if characters.peek() == Some(&'/') {
                    characters.next();
                    regex.push_str("(?:.*/)?");
                } else {
                    regex.push_str(".*");
                }
            }
            '*' => regex.push_str("[^/]*"),
            '?' => regex.push_str("[^/]"),
            '[' => {
                regex.push('[');
                if matches!(characters.peek(), Some('!' | '^')) {
                    characters.next();
                    regex.push('^');
                }
                if characters.peek() == Some(&']') {
                    characters.next();
                    regex.push_str(r"\]");
                }
                loop {
                    match characters.next()? {
                        ']' => {
                            regex.push(']');
                            break;
                        }
                        '\\' => regex.push_str(r"\\"),
                        character => regex.push(character),
                    }
                }
            }
            character => regex.push_str(&escape_literal(&character.to_string())),
        }
    }
    regex.push('$');
    Some(regex)
}
