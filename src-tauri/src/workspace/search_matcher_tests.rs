use super::{
    search_matcher::SearchMatcher,
    search_models::{SearchMode, SearchRequest},
};
use std::sync::atomic::AtomicBool;

fn search(request: SearchRequest, text: &str) -> super::search_matcher::MatchPage {
    SearchMatcher::new(&request)
        .unwrap()
        .rows(text, 0, 500, &AtomicBool::new(false))
        .unwrap()
}

#[test]
fn search_matcher_standard_counts_occurrences_and_returns_source_utf16_columns() {
    let page = search(SearchRequest::fixture("a"), "😀aa\r\nx\ra\n");
    assert_eq!(
        page.matches
            .iter()
            .map(|m| (m.line_number, m.match_count, m.start_column, m.end_column))
            .collect::<Vec<_>>(),
        [(1, 2, 3, 4), (3, 1, 1, 2)]
    );
    assert_eq!(page.matches[0].line_text, "😀aa");
    let page = search(SearchRequest::fixture("a"), "a\u{2028}a");
    assert_eq!(page.matches.len(), 1);
    assert_eq!(page.matches[0].match_count, 2);
}

#[test]
fn search_matcher_regex_whole_word_alternation_and_zero_width_are_icu() {
    let mut request = SearchRequest::fixture("cat|dog");
    request.is_regex = true;
    request.whole_word = true;
    let page = search(request, "cat concat dog dogmatic");
    assert_eq!(page.matches[0].match_count, 2);
    let mut request = SearchRequest::fixture(r"(?=a)");
    request.is_regex = true;
    assert_eq!(search(request, "aa").matches[0].match_count, 2);
    assert!(search(SearchRequest::fixture("[a]"), "a [a]").matches[0].start_column == 3);
}

#[test]
fn search_matcher_literal_whole_word_and_case_options_preserve_standard_behavior() {
    let mut request = SearchRequest::fixture("cat");
    request.whole_word = true;
    request.match_case = true;
    let page = search(request, "cat CAT concatenated\ncat");
    assert_eq!(page.matches.iter().map(|r| r.match_count).sum::<usize>(), 2);
    let mut request = SearchRequest::fixture("a\\nb");
    request.is_regex = true;
    assert!(search(request, "a\nb").matches.is_empty()); // regex remains line-local
}

#[test]
fn search_matcher_multi_line_requires_all_words_and_earliest_location_keeps_source_columns() {
    let mut request = SearchRequest::fixture("tail head");
    request.mode = SearchMode::MultiKeywordLine;
    let page = search(request, "😀 head then tail tail\r\nhead only\ntail HEAD");
    assert_eq!(
        page.matches
            .iter()
            .map(|m| (m.line_number, m.match_count, m.start_column, m.end_column))
            .collect::<Vec<_>>(),
        [(1, 1, 4, 8), (3, 1, 1, 5)]
    );
}

#[test]
fn search_matcher_multi_paragraph_joins_and_resumes_after_whole_paragraph() {
    let mut request = SearchRequest::fixture("alpha beta");
    request.mode = SearchMode::MultiKeywordParagraph;
    let text = "alpha\r\nbeta\r\n \t\r\nbeta\nalpha\n\nalpha only";
    let mut matcher = SearchMatcher::new(&request).unwrap();
    let first = matcher.rows(text, 0, 1, &AtomicBool::new(false)).unwrap();
    assert_eq!(first.resume_after_line, Some(2));
    assert_eq!(first.matches[0].id, "1-2");
    assert_eq!(
        (
            first.matches[0].line_number,
            first.matches[0].line_text.as_str()
        ),
        (1, "alpha beta")
    );
    let next = matcher
        .rows(
            text,
            first.resume_after_line.unwrap(),
            1,
            &AtomicBool::new(false),
        )
        .unwrap();
    assert_eq!(next.resume_after_line, Some(5));
    assert_eq!(next.matches[0].line_number, 4);
    assert!(matcher
        .rows(text, 5, 1, &AtomicBool::new(false))
        .unwrap()
        .matches
        .is_empty());
}

#[test]
fn search_matcher_literal_canonical_full_case_expansions_and_original_columns() {
    for (query, text, expected) in [
        ("CAFÉ z", "😀cafe\u{301} z", Some((3, 8))),
        ("STRASSE z", "Straße z", Some((1, 7))),
        ("s z", "ß z", None),
        ("i z", "İ z", None),
        ("CAFÉ z", "é z", None),
    ] {
        let mut request = SearchRequest::fixture(query);
        request.mode = SearchMode::MultiKeywordLine;
        let page = search(request, text);
        assert_eq!(
            page.matches.first().map(|m| (m.start_column, m.end_column)),
            expected,
            "{query} / {text}"
        );
    }
    let mut request = SearchRequest::fixture("café z");
    request.mode = SearchMode::MultiKeywordLine;
    request.match_case = true;
    assert_eq!(search(request, "cafe\u{301} z").matches[0].end_column, 6);
}

#[test]
fn search_matcher_literal_known_foundation_scalar_differences_are_explicit() {
    for (query, text, expected) in [
        ("𐐨 z", "𐐀 z", true),
        ("👋 z", "👋🏽 z", true),
        ("♥ z", "♥\u{fe0e} z", true),
        ("👩 z", "👨‍👩‍👧 z", true),
        ("\u{301} z", "e\u{301} z", false),
    ] {
        let mut request = SearchRequest::fixture(query);
        request.mode = SearchMode::MultiKeywordLine;
        assert_eq!(
            !search(request, text).matches.is_empty(),
            expected,
            "{query}"
        );
    }
}

#[test]
fn search_matcher_pages_large_result_set_without_duplicate_lines() {
    let text = (0..1003).map(|_| "x x").collect::<Vec<_>>().join("\n");
    let mut matcher = SearchMatcher::new(&SearchRequest::fixture("x")).unwrap();
    let cancel = AtomicBool::new(false);
    let a = matcher.rows(&text, 0, 500, &cancel).unwrap();
    let b = matcher.rows(&text, 500, 500, &cancel).unwrap();
    let c = matcher.rows(&text, 1000, 500, &cancel).unwrap();
    assert_eq!(
        (a.matches.len(), b.matches.len(), c.matches.len()),
        (500, 500, 3)
    );
    assert_eq!(
        (
            a.resume_after_line,
            b.resume_after_line,
            c.resume_after_line
        ),
        (Some(500), Some(1000), None)
    );
    assert_eq!(c.matches[0].line_number, 1001);
}

#[test]
fn search_matcher_preview_uses_two_hundred_graphemes_and_preserves_range() {
    let text = format!("  {}x  ", "😀".repeat(201));
    let row = search(SearchRequest::fixture("x"), &text).matches.remove(0);
    assert_eq!(row.line_text, format!("{}…", "😀".repeat(200)));
    assert_eq!((row.start_column, row.end_column), (405, 406));
}

#[test]
fn search_matcher_invalid_queries_modes_regex_and_cancellation_fail_explicitly() {
    for count in [1, 9] {
        let mut request = SearchRequest::fixture(&vec!["word"; count].join(" "));
        request.mode = SearchMode::MultiKeywordLine;
        assert!(SearchMatcher::new(&request).is_err());
    }
    let mut request = SearchRequest::fixture("[");
    request.is_regex = true;
    assert!(SearchMatcher::new(&request).is_err());
    assert!(SearchMatcher::new(&SearchRequest::fixture(" \n ")).is_err());
    let mut matcher = SearchMatcher::new(&SearchRequest::fixture("x")).unwrap();
    assert_eq!(
        matcher
            .rows("x", 0, 10, &AtomicBool::new(true))
            .unwrap_err()
            .code,
        "workspaceSearchCancelled"
    );
    assert!(matcher.rows("x", 0, 0, &AtomicBool::new(false)).is_err());
}

fn literal_range(query: &str, text: &str, match_case: bool) -> Option<(usize, usize)> {
    let cancel = AtomicBool::new(false);
    let text = super::search_literal::LiteralText::new(text, match_case, &cancel).unwrap();
    text.find(
        &super::search_literal::normalize_query(query, match_case),
        &cancel,
    )
    .unwrap()
}

#[test]
fn search_matcher_canonical_accent_before_zwj_excludes_zwj_from_source_columns() {
    // Foundation.range fixtures: decomposed café spans 5 UTF-16 units and
    // composed café spans 4, even when ZWJ shares the last grapheme.
    for (query, text, match_case, expected) in [
        ("CAFÉ", "😀cafe\u{301}\u{200d} z", false, Some((2, 7))),
        ("café", "😀cafe\u{301}\u{200d} z", true, Some((2, 7))),
        ("cafe\u{301}", "😀café\u{200d} z", true, Some((2, 6))),
        ("CAFÉ", "😀café\u{200d} z", false, Some((2, 6))),
    ] {
        assert_eq!(literal_range(query, text, match_case), expected, "{text}");
    }
    let mut request = SearchRequest::fixture("CAFÉ z");
    request.mode = SearchMode::MultiKeywordLine;
    let row = search(request, "😀cafe\u{301}\u{200d} z").matches.remove(0);
    assert_eq!((row.start_column, row.end_column), (3, 8));
}

#[test]
fn search_matcher_canonical_prefix_does_not_ignore_attached_marks_or_cgj() {
    for text in ["e\u{301}\u{34f}", "e\u{301}\u{300}", "e\u{301}\u{323}"] {
        assert_eq!(literal_range("é", text, false), None, "{text}");
    }
    assert_eq!(
        literal_range("é\u{34f}", "e\u{301}\u{34f}", false),
        Some((0, 3))
    );
    assert_eq!(literal_range("각", "각\u{200d}", true), Some((0, 1)));
    assert_eq!(literal_range("각", "각\u{200d}", true), None);
    assert_eq!(literal_range("각", "각", true), Some((0, 3)));
}

#[test]
fn search_matcher_canonical_reordering_maps_whole_original_span() {
    for match_case in [true, false] {
        assert_eq!(
            literal_range("ẹ\u{301}", "😀e\u{301}\u{323} z", match_case),
            Some((2, 5))
        );
        assert_eq!(literal_range("ẹ", "😀e\u{301}\u{323} z", match_case), None);
        assert_eq!(literal_range("é", "😀e\u{301}\u{323} z", match_case), None);
        assert_eq!(
            literal_range("ạ\u{301}\u{301}", "a\u{301}\u{323}\u{301}", match_case),
            Some((0, 4))
        );
        assert_eq!(
            literal_range("ạ\u{301}", "a\u{301}\u{323}\u{301}", match_case),
            None
        );
    }
}

#[test]
fn search_matcher_partial_case_expansions_are_rejected_but_complete_expansions_keep_ranges() {
    for query in ["s", "sss"] {
        assert_eq!(literal_range(query, "ßß z", false), None, "{query}");
    }
    assert_eq!(literal_range("SS", "😀ßß z", false), Some((2, 3)));
    assert_eq!(literal_range("SSSS", "😀ßß z", false), Some((2, 4)));
    assert_eq!(literal_range("ss", "ß ss", true), Some((2, 4)));
    assert_eq!(literal_range("i", "İ i", false), Some((2, 3)));
    assert_eq!(literal_range("s", "ß s", false), Some((2, 3)));
}

#[test]
fn search_matcher_equal_keyword_locations_keep_first_keyword_after_expansion() {
    for (query, end_column) in [("SSSS SS", 3), ("SS SSSS", 2)] {
        let mut request = SearchRequest::fixture(query);
        request.mode = SearchMode::MultiKeywordLine;
        let row = search(request, "ßß").matches.remove(0);
        assert_eq!((row.start_column, row.end_column), (1, end_column));
    }
}

#[test]
fn search_matcher_paragraph_canonical_zwj_match_resumes_after_paragraph_end() {
    let mut request = SearchRequest::fixture("CAFÉ z");
    request.mode = SearchMode::MultiKeywordParagraph;
    let mut matcher = SearchMatcher::new(&request).unwrap();
    let text = "😀cafe\u{301}\u{200d}\r\nz\r\n\r\ncafé\u{200d}\nz";
    let cancel = AtomicBool::new(false);
    let a = matcher.rows(text, 0, 1, &cancel).unwrap();
    let b = matcher
        .rows(text, a.resume_after_line.unwrap(), 1, &cancel)
        .unwrap();
    assert_eq!(
        (
            a.matches[0].line_number,
            a.matches[0].start_column,
            a.matches[0].end_column
        ),
        (1, 3, 8)
    );
    assert_eq!(
        (a.matches[0].id.as_str(), a.resume_after_line),
        ("1-2", Some(2))
    );
    assert_eq!(
        (b.matches[0].id.as_str(), b.resume_after_line),
        ("4-5", Some(5))
    );
    assert!(matcher
        .rows(text, 5, 1, &cancel)
        .unwrap()
        .matches
        .is_empty());
}

#[test]
fn search_matcher_literal_windows_preserve_matches_across_utf8_chunk_boundaries() {
    let ascii = format!("{}needle", "x".repeat(16 * 1024 - 3));
    assert_eq!(
        literal_range("needle", &ascii, true),
        Some((16 * 1024 - 3, 16 * 1024 + 3))
    );
    let unicode = format!("{}😀cafe\u{301}\u{200d}", "x".repeat(16 * 1024 - 1));
    assert_eq!(
        literal_range("CAFÉ", &unicode, false),
        Some((16 * 1024 + 1, 16 * 1024 + 6))
    );
    assert_eq!(literal_range("absent", &unicode, false), None);
}

#[test]
fn search_matcher_literal_cancellation_and_keyword_count_details_are_explicit() {
    use std::sync::atomic::Ordering;
    let cancel = AtomicBool::new(true);
    assert_eq!(
        super::search_literal::LiteralText::new("cafe\u{301}", false, &cancel)
            .unwrap_err()
            .code,
        "workspaceSearchCancelled"
    );
    cancel.store(false, Ordering::Release);
    let mapped = super::search_literal::LiteralText::new("cafe\u{301}", false, &cancel).unwrap();
    cancel.store(true, Ordering::Release);
    for query in ["café", "missing", ""] {
        assert_eq!(
            mapped.find(query, &cancel).unwrap_err().code,
            "workspaceSearchCancelled"
        );
    }
    for count in [1, 9] {
        let mut request = SearchRequest::fixture(&vec!["word"; count].join(" "));
        request.mode = SearchMode::MultiKeywordLine;
        let Err(error) = SearchMatcher::new(&request) else {
            panic!("invalid keyword count accepted")
        };
        assert_eq!(error.code, "workspaceSearchQuery");
        assert_eq!(error.detail, format!("multi-keyword count={count}"));
    }
}

#[test]
fn search_matcher_long_literal_lines_cancel_during_mapping_and_bounded_find() {
    use super::search_literal::LiteralText;
    use std::sync::atomic::Ordering;
    // Exercise many ASCII clusters and one very large combining cluster.
    // Cancel at a work checkpoint after construction has already started.
    for source in [
        "x".repeat(1_000_000),
        format!("e{}", "\u{301}".repeat(250_000)),
    ] {
        let cancel = AtomicBool::new(false);
        let mut reached = 0;
        let result = LiteralText::new_with_hook(&source, false, &cancel, |offset| {
            if offset > 0 {
                reached = offset;
                cancel.store(true, Ordering::Release);
            }
        });
        assert_eq!(result.unwrap_err().code, "workspaceSearchCancelled");
        assert!(reached > 0 && reached < 64 * 1024);
    }
    let cancel = AtomicBool::new(false);
    let mapped = LiteralText::new(&"x".repeat(1_000_000), false, &cancel).unwrap();
    let mut reached = 0;
    let result = mapped.find_with_hook("missing", &cancel, |offset| {
        if offset > 0 {
            reached = offset;
            cancel.store(true, Ordering::Release);
        }
    });
    assert_eq!(result.unwrap_err().code, "workspaceSearchCancelled");
    assert!(reached > 0 && reached < 64 * 1024);
}
