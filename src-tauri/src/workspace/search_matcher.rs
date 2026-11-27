use super::{
    search_literal::{normalize_query, LiteralText},
    search_models::{SearchLineMatch, SearchMode, SearchRequest},
    search_read::cancelled,
    search_regex::{escape_literal, IcuRegex},
    search_whitespace::{trim_line_preview, trim_search_text},
};
use crate::files::FileError;
use std::sync::atomic::AtomicBool;
use unicode_segmentation::UnicodeSegmentation;

#[derive(Debug)]
pub(super) struct MatchPage {
    pub matches: Vec<SearchLineMatch>,
    pub resume_after_line: Option<usize>,
}
pub(super) struct SearchMatcher {
    mode: SearchMode,
    match_case: bool,
    regex: Option<IcuRegex>,
    keywords: Vec<String>,
}

impl SearchMatcher {
    pub fn new(request: &SearchRequest) -> Result<Self, FileError> {
        let query = trim_search_text(&request.query);
        if query.is_empty() {
            return Err(FileError::new("workspaceSearchQuery", "empty query"));
        }
        let mode = if request.is_regex {
            SearchMode::Standard
        } else {
            request.mode
        };
        let (regex, keywords) = if mode == SearchMode::Standard {
            let core = if request.is_regex {
                query.to_owned()
            } else {
                escape_literal(query)
            };
            let pattern = if request.whole_word {
                if request.is_regex {
                    format!(r"\b(?:{core})\b")
                } else {
                    format!(r"\b{core}\b")
                }
            } else {
                core
            };
            (
                Some(IcuRegex::compile(&pattern, request.match_case)?),
                vec![],
            )
        } else {
            // main uses Character.isWhitespace here, whose 25 scalars exclude
            // U+200B even though Foundation's input trim includes that scalar.
            let keywords: Vec<_> = query
                .split(char::is_whitespace)
                .filter(|word| !word.is_empty())
                .map(|word| normalize_query(word, request.match_case))
                .collect();
            if !(2..=8).contains(&keywords.len()) {
                return Err(FileError::new(
                    "workspaceSearchQuery",
                    format!("multi-keyword count={}", keywords.len()),
                ));
            }
            (None, keywords)
        };
        Ok(Self {
            mode,
            match_case: request.match_case,
            regex,
            keywords,
        })
    }

    pub fn rows(
        &mut self,
        text: &str,
        after_line: usize,
        max_rows: usize,
        cancel: &AtomicBool,
    ) -> Result<MatchPage, FileError> {
        cancelled(cancel)?;
        if max_rows == 0 {
            return Err(FileError::new(
                "state",
                "positive search row limit required",
            ));
        }
        let lines = editor_lines(text, cancel)?;
        let mut matches = Vec::new();
        if self.mode == SearchMode::MultiKeywordParagraph {
            let mut offset = 0;
            while offset < lines.len() {
                cancelled(cancel)?;
                if trim_search_text(lines[offset]).is_empty() {
                    offset += 1;
                    continue;
                }
                let first = offset;
                while offset < lines.len() && !trim_search_text(lines[offset]).is_empty() {
                    cancelled(cancel)?;
                    offset += 1;
                }
                let end_line = offset;
                if end_line <= after_line {
                    continue;
                }
                let paragraph = &lines[first..offset];
                cancelled(cancel)?;
                let joined = LiteralText::new(&paragraph.join("\n"), self.match_case, cancel)?;
                if !self.all_keywords(&joined, cancel)? {
                    continue;
                }
                for (row, line) in paragraph.iter().enumerate() {
                    let mapped = LiteralText::new(line, self.match_case, cancel)?;
                    if let Some(range) = self.earliest(&mapped, cancel)? {
                        matches.push(make_match(
                            format!("{}-{end_line}", first + 1),
                            first + row + 1,
                            &paragraph.join(" "),
                            1,
                            range,
                            true,
                        ));
                        break;
                    }
                }
                if matches.len() >= max_rows {
                    cancelled(cancel)?;
                    return Ok(MatchPage {
                        matches,
                        resume_after_line: Some(end_line),
                    });
                }
            }
        } else {
            for (offset, line) in lines.into_iter().enumerate().skip(after_line) {
                cancelled(cancel)?;
                let (count, range) = if let Some(regex) = &mut self.regex {
                    let ranges = regex.find_all(line, cancel)?;
                    (ranges.len(), ranges.first().copied())
                } else {
                    let mapped = LiteralText::new(line, self.match_case, cancel)?;
                    let all = self.all_keywords(&mapped, cancel)?;
                    if all {
                        (1, self.earliest(&mapped, cancel)?)
                    } else {
                        (0, None)
                    }
                };
                if let Some(range) = range {
                    let line_number = offset + 1;
                    matches.push(make_match(
                        line_number.to_string(),
                        line_number,
                        line,
                        count,
                        range,
                        false,
                    ));
                    if matches.len() >= max_rows {
                        cancelled(cancel)?;
                        return Ok(MatchPage {
                            matches,
                            resume_after_line: Some(line_number),
                        });
                    }
                }
            }
        }
        cancelled(cancel)?;
        Ok(MatchPage {
            matches,
            resume_after_line: None,
        })
    }

    fn all_keywords(&self, text: &LiteralText, cancel: &AtomicBool) -> Result<bool, FileError> {
        for query in &self.keywords {
            if text.find(query, cancel)?.is_none() {
                return Ok(false);
            }
        }
        cancelled(cancel)?;
        Ok(true)
    }

    fn earliest(
        &self,
        line: &LiteralText,
        cancel: &AtomicBool,
    ) -> Result<Option<(usize, usize)>, FileError> {
        let mut earliest = None;
        for query in &self.keywords {
            if let Some(range) = line.find(query, cancel)? {
                // Preserve the first keyword when locations are equal, as main.
                if earliest.is_none_or(|prior: (usize, usize)| range.0 < prior.0) {
                    earliest = Some(range);
                }
            }
        }
        cancelled(cancel)?;
        Ok(earliest)
    }
}

fn make_match(
    id: String,
    line_number: usize,
    line: &str,
    match_count: usize,
    range: (usize, usize),
    paragraph: bool,
) -> SearchLineMatch {
    let line = if paragraph {
        trim_search_text(line)
    } else {
        trim_line_preview(line)
    };
    let mut graphemes = line.graphemes(true);
    let mut line_text: String = graphemes.by_ref().take(200).collect();
    if graphemes.next().is_some() {
        line_text.push('…');
    }
    SearchLineMatch {
        id,
        line_number,
        line_text,
        match_count,
        start_column: range.0 + 1,
        end_column: range.1 + 1,
    }
}

fn editor_lines<'a>(text: &'a str, cancel: &AtomicBool) -> Result<Vec<&'a str>, FileError> {
    // Monaco recognizes CRLF, LF and CR. Keep other Unicode separators within
    // the same editor line, and never split a Windows CRLF pair twice.
    let mut lines = Vec::new();
    let bytes = text.as_bytes();
    let mut start = 0;
    let mut cursor = 0;
    let mut next_check = 0;
    while cursor < bytes.len() {
        if cursor >= next_check {
            cancelled(cancel)?;
            next_check = cursor + 16 * 1024;
        }
        if bytes[cursor] == b'\r' || bytes[cursor] == b'\n' {
            lines.push(&text[start..cursor]);
            if bytes[cursor] == b'\r' && bytes.get(cursor + 1) == Some(&b'\n') {
                cursor += 1;
            }
            start = cursor + 1;
        }
        cursor += 1;
    }
    lines.push(&text[start..]);
    cancelled(cancel)?;
    Ok(lines)
}
