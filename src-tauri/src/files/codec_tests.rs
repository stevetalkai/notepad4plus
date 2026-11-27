use super::codec::{decode, encode};

#[test]
fn main_common_encoding_samples_detect_and_round_trip() {
    let samples = [
        ("utf-16le", "中文测试 English 123"),
        ("windows-1252", "Cafe € resume – quote “x”"),
        ("gbk", "中文测试 简体 Windows"),
        ("gb18030", "中文测试 简体 Windows"),
        ("big5", "繁體中文 測試 Windows"),
        ("shift-jis", "日本語 テスト Windows"),
    ];
    for (encoding, text) in samples {
        let bytes = encode(text, encoding, false).unwrap();
        let decoded = decode(&bytes, None).unwrap();
        assert_eq!(decoded.text, text, "{encoding}");
        assert_eq!(
            encode(&decoded.text, &decoded.encoding, decoded.bom).unwrap(),
            bytes,
            "{encoding}"
        );
    }
}

#[test]
fn explicit_encodings_and_signatures_round_trip() {
    for (encoding, text) in [
        ("utf-8", "中文😀\r\n"),
        ("utf-16le", "中文😀\r\n"),
        ("utf-16be", "中文😀\r\n"),
        ("gbk", "简体中文"),
        ("gb18030", "中文𠀀😀"),
        ("big5", "繁體中文"),
        ("shift-jis", "日本語テスト"),
        ("windows-949", "한국어 테스트"),
        ("windows-1252", "€ café – “x”"),
        ("latin-1", "café\u{0081}"),
        ("ascii", "plain"),
    ] {
        for bom in [false, true] {
            let bytes = encode(text, encoding, bom).unwrap();
            let decoded = decode(&bytes, Some(encoding)).unwrap();
            assert_eq!(decoded.text, text, "{encoding}");
            assert_eq!(encode(&decoded.text, encoding, decoded.bom).unwrap(), bytes);
        }
    }
}

#[test]
fn latin1_and_windows1252_are_distinct() {
    assert_eq!(decode(&[0x80], Some("latin-1")).unwrap().text, "\u{0080}");
    assert_eq!(decode(&[0x80], Some("windows-1252")).unwrap().text, "€");
    assert!(encode("€", "latin-1", false).is_err());
    assert!(encode("中文", "ascii", false).is_err());
    assert!(encode("😀", "gbk", false).is_err());
}

#[test]
fn slices_and_bomless_utf16_follow_main_heuristic() {
    for encoding in ["utf-16le", "utf-16be"] {
        let mut full = vec![0xaa, 0xbb, 0xcc, 0xdd];
        full.extend(encode("utf16 slice", encoding, false).unwrap());
        let decoded = decode(&full[4..], None).unwrap();
        assert_eq!(decoded.text, "utf16 slice");
        assert_eq!(decoded.encoding, encoding);
        assert!(!decoded.bom);
    }
}

#[test]
fn refuses_invalid_sequences_instead_of_inserting_replacement_characters() {
    for (bytes, encoding) in [
        (&[0xff][..], "utf-8"),
        (&[0xff, 0xfe, 1][..], "utf-16le"),
        (&[0xff, 0xfe, 0, 0xd8][..], "utf-16le"),
        (&[0x81][..], "gbk"),
    ] {
        assert!(decode(bytes, Some(encoding)).is_err());
    }
    assert!(decode(&[0, 1], None).is_err());
}
