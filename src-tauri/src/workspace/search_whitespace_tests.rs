use super::{
    search_filter::SearchFilter,
    search_matcher::{MatchPage, SearchMatcher},
    search_models::{SearchMode, SearchRequest},
    search_whitespace::{is_search_whitespace, trim_line_preview, trim_search_text},
};
use std::{path::Path, sync::atomic::AtomicBool};

fn search(query: &str, mode: SearchMode, text: &str) -> MatchPage {
    let mut request = SearchRequest::fixture(query);
    request.mode = mode;
    SearchMatcher::new(&request)
        .unwrap()
        .rows(text, 0, 500, &AtomicBool::new(false))
        .unwrap()
}

#[test]
fn search_whitespace_matches_fixed_foundation_twenty_six_scalars() {
    // Measured with CharacterSet.whitespacesAndNewlines over every Unicode
    // scalar; keep this list independent of Rust's evolving whitespace table.
    let actual: Vec<_> = (0..=0x10ffff)
        .filter_map(char::from_u32)
        .filter(|&point| is_search_whitespace(point))
        .map(u32::from)
        .collect();
    assert_eq!(
        actual,
        [
            0x9, 0xa, 0xb, 0xc, 0xd, 0x20, 0x85, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003,
            0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x200b, 0x2028, 0x2029, 0x202f,
            0x205f, 0x3000,
        ]
    );
    for point in ['\0', '\u{180e}', '\u{2060}', '\u{feff}'] {
        assert!(!is_search_whitespace(point));
    }
}

#[test]
fn search_whitespace_query_trim_preserves_content_and_non_whitespace_format_characters() {
    assert_eq!(
        trim_search_text("\u{85}\u{200b} needle \u{200b}\u{85}"),
        "needle"
    );
    assert_eq!(trim_search_text(" \u{85}\u{200b}\n"), "");
    assert_eq!(
        trim_search_text(" \u{feff}needle\u{feff} "),
        "\u{feff}needle\u{feff}"
    );
    assert_eq!(trim_search_text(" \0needle\0 "), "\0needle\0");
    assert_eq!(
        trim_search_text(" alpha\u{200b}beta\u{85}gamma "),
        "alpha\u{200b}beta\u{85}gamma"
    );
}

#[test]
fn search_whitespace_matcher_trims_query_ends_but_feff_is_a_real_query() {
    let row = search(
        "\u{85}\u{200b}needle\u{200b}\u{85}",
        SearchMode::Standard,
        "needle",
    )
    .matches
    .remove(0);
    assert_eq!((row.start_column, row.end_column), (1, 7));
    assert_eq!(row.line_text, "needle");
    let error = SearchMatcher::new(&SearchRequest::fixture("\u{85}\u{200b} \n"));
    assert!(matches!(error, Err(error) if error.code == "workspaceSearchQuery"));
    let row = search(" \u{feff} ", SearchMode::Standard, "\u{feff}")
        .matches
        .remove(0);
    assert_eq!((row.start_column, row.end_column), (1, 2));
    assert_eq!(row.line_text, "\u{feff}");
}

#[test]
fn search_whitespace_keywords_split_nel_but_keep_zero_width_space_and_feff() {
    for separator in ['\u{85}', '\t', ' ', '\u{a0}', '\u{3000}'] {
        let query = format!("alpha{separator}beta");
        assert_eq!(
            search(&query, SearchMode::MultiKeywordLine, "alpha beta")
                .matches
                .len(),
            1
        );
    }
    for separator in ['\u{200b}', '\u{feff}'] {
        let token = format!("alpha{separator}beta");
        let mut request = SearchRequest::fixture(&token);
        request.mode = SearchMode::MultiKeywordLine;
        let Err(error) = SearchMatcher::new(&request) else {
            panic!("format character split the keyword")
        };
        assert_eq!(error.detail, "multi-keyword count=1");
        let query = format!("{token} z");
        assert!(search(&query, SearchMode::MultiKeywordLine, "alpha beta z")
            .matches
            .is_empty());
        assert_eq!(
            search(&query, SearchMode::MultiKeywordLine, &query)
                .matches
                .len(),
            1
        );
    }
}

#[test]
fn search_whitespace_paragraph_blank_nel_and_zero_width_space_split_but_feff_does_not() {
    for blank in ["\u{85}", "\u{200b}", " \u{85}\u{200b} "] {
        let text = format!("alpha\n{blank}\nbeta");
        assert!(
            search("alpha beta", SearchMode::MultiKeywordParagraph, &text)
                .matches
                .is_empty()
        );
    }
    let row = search(
        "alpha beta",
        SearchMode::MultiKeywordParagraph,
        "alpha\n\u{feff}\nbeta",
    )
    .matches
    .remove(0);
    assert_eq!(row.id, "1-3");
    assert_eq!(row.line_text, "alpha \u{feff} beta");
}

#[test]
fn search_whitespace_previews_preserve_main_line_and_paragraph_trim_difference() {
    assert_eq!(trim_line_preview("\u{200b} needle \u{200b}"), "needle");
    for separator in ['\u{85}', '\u{2028}', '\u{2029}'] {
        let line = format!("{separator}needle{separator}");
        assert_eq!(trim_line_preview(&line), line);
        assert_eq!(
            search("needle", SearchMode::Standard, &line).matches[0].line_text,
            line
        );
    }
    let row = search(
        "alpha beta",
        SearchMode::MultiKeywordParagraph,
        "\u{85}\u{200b}alpha\nbeta\u{85}\u{200b}",
    )
    .matches
    .remove(0);
    assert_eq!(row.line_text, "alpha beta");
    assert_eq!((row.start_column, row.end_column), (3, 8));
    assert_eq!(
        trim_line_preview(" \u{feff}needle\u{feff} "),
        "\u{feff}needle\u{feff}"
    );
}

#[test]
fn search_whitespace_filter_trims_foundation_ends_and_retains_feff_patterns() {
    let cancel = AtomicBool::new(false);
    let mut filter = SearchFilter::new(&[], "\u{85}\u{200b}*.txt\u{200b}\u{85}", "").unwrap();
    assert!(filter
        .matches(Path::new("note.txt"), "note.txt", &cancel)
        .unwrap());
    assert!(!filter
        .matches(Path::new("note.md"), "note.md", &cancel)
        .unwrap());
    let mut filter = SearchFilter::new(&[], "\u{feff}*.txt\u{feff}", "").unwrap();
    assert!(!filter
        .matches(Path::new("note.txt"), "note.txt", &cancel)
        .unwrap());
    let name = "\u{feff}note.txt\u{feff}";
    assert!(filter.matches(Path::new(name), name, &cancel).unwrap());
    let mut filter = SearchFilter::new(
        &[],
        "",
        "\u{85}\u{200b}alpha\u{200b}\u{85}； \u{85}\u{200b} ",
    )
    .unwrap();
    assert!(filter
        .matches(Path::new("alpha.txt"), "alpha.txt", &cancel)
        .unwrap());
    let mut filter = SearchFilter::new(&[], "", " \u{feff}alpha\u{feff} ").unwrap();
    assert!(!filter
        .matches(Path::new("alpha.txt"), "alpha.txt", &cancel)
        .unwrap());
    let name = "\u{feff}alpha\u{feff}.txt";
    assert!(filter.matches(Path::new(name), name, &cancel).unwrap());
}
