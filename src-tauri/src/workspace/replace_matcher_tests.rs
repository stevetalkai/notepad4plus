// Fixed-main WorkspaceReplaceRegressionTests plus real macOS Foundation
// string-only oracle fixtures (test-artifacts/r06-replace-foundation-oracle.jsonl).
use super::replace_matcher::ReplaceMatcher;
use crate::files::MAX_FILE_BYTES;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::{Duration, Instant};

fn transform(
    query: &str,
    replacement: &str,
    text: &str,
    whole_word: bool,
    is_regex: bool,
) -> (String, usize, bool) {
    let result = ReplaceMatcher::new(query, replacement, true, whole_word, is_regex)
        .unwrap()
        .transform(text, &AtomicBool::new(false))
        .unwrap();
    (result.text, result.match_count, result.changed)
}

#[test]
fn replace_literal_template_syntax_and_pattern_metacharacters_remain_literal() {
    for (query, replacement, text, expected) in [
        ("price", "$100", "cost: price", "cost: $100"),
        (
            "placeholder",
            r"C:\temp\$0",
            "dir: placeholder",
            r"dir: C:\temp\$0",
        ),
        ("[(a)]", r"$0/$1/$&/\n/\", "[(a)]", r"$0/$1/$&/\n/\"),
    ] {
        assert_eq!(
            transform(query, replacement, text, false, false),
            (expected.into(), 1, true)
        );
    }
}

#[test]
fn replace_regex_preserves_capture_references_and_whole_word_group_numbers() {
    assert_eq!(
        transform(r"name: (\w+)", "user=$1", "name: alice", false, true),
        ("user=alice".into(), 1, true)
    );
    assert_eq!(
        transform(r"name(\d+)", "$1", "name42 name420x", true, true),
        ("42 name420x".into(), 1, true)
    );
    assert_eq!(
        transform("cat|dog", "$0!", "cat category dog dogmatic", true, true),
        ("cat! category dog! dogmatic".into(), 2, true)
    );
    assert_eq!(
        transform("cat", "dog", "cat category cat", true, true),
        ("dog category dog".into(), 2, true)
    );
}

#[test]
fn replace_foundation_templates_with_two_captures_match_native_oracle() {
    for (template, expected) in [
        ("$0", "a ab"),
        ("$1", "a a"),
        ("$2", " b"),
        ("$3", " "),
        ("$9", " "),
        ("$10", "a0 a0"),
        ("$100", "a00 a00"),
        ("$01", "a1 ab1"),
        ("$02", "a2 ab2"),
        ("$001", "a01 ab01"),
        ("$&", "$& $&"),
        ("$$", "$$ $$"),
        ("$x", "$x $x"),
        ("${1}", "${1} ${1}"),
        ("${name}", "${name} ${name}"),
        (r"\$1", "$1 $1"),
        (r"\n", "n n"),
        (r"\\", r"\ \"),
        (r"\", " "),
        (r"x\ay", "xay xay"),
        (r"\$0", "$0 $0"),
        ("$１", "$１ $１"),
        ("$٠", "$٠ $٠"),
    ] {
        let (text, count, _) = transform("(a)(b)?", template, "a ab", false, true);
        assert_eq!(text, expected, "template {template:?}");
        assert_eq!(count, 2);
    }
}

#[test]
fn replace_foundation_template_digit_width_uses_capture_count_not_maximum_valid_prefix() {
    let pattern = "(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)(k)(l)";
    for (template, expected) in [
        ("$10", "j"),
        ("$12", "l"),
        ("$13", ""),
        ("$99", ""),
        ("$100", "j0"),
        ("$01", "a"),
        ("$001", "abcdefghijkl1"),
    ] {
        let (text, count, _) = transform(pattern, template, "abcdefghijkl", false, true);
        assert_eq!(text, expected, "template {template:?}");
        assert_eq!(count, 1);
    }
    assert_eq!(
        transform("a", "$100", "a", false, true),
        ("00".into(), 1, true)
    );
}

#[test]
fn replace_does_not_expand_template_syntax_inside_captured_text() {
    assert_eq!(
        transform("(.+)", "$1", r"$1\x", false, true),
        (r"$1\x".into(), 1, false)
    );
    assert_eq!(
        transform("(?<word>a)", "${word}", "a", false, true),
        ("${word}".into(), 1, true)
    );
    assert_eq!(
        transform("(a)", r"\😀", "a", false, true),
        ("😀".into(), 1, true)
    );
}

#[test]
fn replace_matches_the_entire_document_with_multiline_anchors_and_cross_line_patterns() {
    assert_eq!(
        transform(r"a\r?\nb", "joined", "a\r\nb\n a\nb", false, true),
        ("joined\n joined".into(), 2, true)
    );
    assert_eq!(
        transform("^", "<>", "a\r\nb\n", false, true),
        ("<>a\r\n<>b\n".into(), 2, true)
    );
    assert_eq!(
        transform("$", "<>", "a\r\nb\n", false, true),
        ("a<>\r\nb<>\n<>".into(), 3, true)
    );
    assert_eq!(
        transform(".", "X", "a\nb", false, true),
        ("X\nX".into(), 2, true)
    );
    assert_eq!(
        transform("(?s).", "X", "a\nb", false, true),
        ("XXX".into(), 3, true)
    );
}

#[test]
fn replace_zero_width_progress_empty_subject_and_terminal_matches_match_foundation() {
    for (query, replacement, source, expected, count) in [
        ("(?:)", "<>", "😀a", "<>😀<>a<>", 3),
        ("a*", "<$0>", "a", "<a><>", 2),
        ("(?<=😀)", "<>", "😀a", "😀<>a", 1),
        ("(?:)", "x", "", "x", 1),
        ("(?:|a)", "<>", "a", "<>a<>", 2),
    ] {
        assert_eq!(
            transform(query, replacement, source, false, true),
            (expected.into(), count, true)
        );
    }
    assert_eq!(
        transform("(?:)", "", "😀a", false, true),
        ("😀a".into(), 3, false)
    );
}

#[test]
fn replace_unicode_lookaround_backreferences_and_case_use_real_icu() {
    assert_eq!(
        transform(r"(?<=😀)(\w+) \1", "[$1]", "😀écho écho", false, true),
        ("😀[écho]".into(), 1, true)
    );
    let result = ReplaceMatcher::new("straße", "road", false, false, false)
        .unwrap()
        .transform("STRASSE", &AtomicBool::new(false))
        .unwrap();
    assert_eq!(result.text, "road");
    assert_eq!(result.match_count, 1);
    // main executes escaped ICU regex even in literal mode; directory-row
    // literal canonical-equivalence matching is a different original algorithm.
    assert_eq!(
        transform("café", "x", "cafe\u{301}", false, false),
        ("cafe\u{301}".into(), 0, false)
    );
}

#[test]
fn replace_deletion_no_match_and_identical_output_report_the_actual_match_count() {
    assert_eq!(
        transform("a", "", "aba", false, false),
        ("b".into(), 2, true)
    );
    assert_eq!(
        transform("a", "a", "aba", false, false),
        ("aba".into(), 2, false)
    );
    assert_eq!(
        transform("x", "anything", "aba", false, false),
        ("aba".into(), 0, false)
    );
    assert!(ReplaceMatcher::new("[", "", true, false, true).is_err());
    assert!(ReplaceMatcher::new("", "", true, false, true).is_err());
}

#[test]
fn replace_cancellation_never_returns_partial_text_and_matcher_can_be_reused() {
    let mut matcher = ReplaceMatcher::new("a", "b", true, false, false).unwrap();
    let cancel = AtomicBool::new(true);
    assert_eq!(
        matcher.transform("aaa", &cancel).unwrap_err().code,
        "workspaceSearchCancelled"
    );
    cancel.store(false, Ordering::Release);
    let result = matcher.transform("aaa", &cancel).unwrap();
    assert_eq!(result.text, "bbb");
    assert_eq!(result.match_count, 3);
}

#[test]
fn replace_cancellation_interrupts_backtracking_inside_a_single_document() {
    let cancel = Arc::new(AtomicBool::new(false));
    let signaller = cancel.clone();
    let mut matcher = ReplaceMatcher::new("(A+)+B", "x", true, false, true).unwrap();
    let clock = Instant::now();
    let worker = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(10));
        signaller.store(true, Ordering::Release);
    });
    let result = matcher.transform(&"A".repeat(50_000), &cancel);
    worker.join().unwrap();
    assert_eq!(result.unwrap_err().code, "workspaceSearchCancelled");
    assert!(clock.elapsed() < Duration::from_secs(5));
}

#[test]
fn replace_actual_utf8_output_limit_allows_64_mib_and_rejects_expansion_beyond_it() {
    let replacement = "x".repeat(1024 * 1024);
    let mut matcher = ReplaceMatcher::new("a", &replacement, true, false, false).unwrap();
    let cancel = AtomicBool::new(false);
    {
        let result = matcher.transform(&"a".repeat(64), &cancel).unwrap();
        assert_eq!(result.text.len() as u64, MAX_FILE_BYTES);
        assert_eq!(result.match_count, 64);
    }
    assert_eq!(
        matcher
            .transform(&"a".repeat(65), &cancel)
            .unwrap_err()
            .code,
        "workspaceReplaceOutputTooLarge"
    );
    let mut unicode =
        ReplaceMatcher::new("(?:)", &"€".repeat(1024 * 1024), true, false, true).unwrap();
    assert_eq!(
        unicode
            .transform(&"a".repeat(22), &cancel)
            .unwrap_err()
            .code,
        "workspaceReplaceOutputTooLarge"
    );
    let small = matcher.transform("a", &cancel).unwrap();
    assert_eq!(small.text.len(), 1024 * 1024);
    assert_eq!(small.match_count, 1);
}
