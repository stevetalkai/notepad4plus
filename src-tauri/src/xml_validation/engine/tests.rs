//! Prepared full-engine regressions; root runs them once after all native sources freeze.
use super::*;
use std::{
    collections::HashMap,
    io::{self, Cursor, Read},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    },
};

const DOCUMENT: &str = "file:///rules/document.xml";
const RULE_DTD: &str = "file:///rules/main.dtd";
const RULE_XSD: &str = "file:///rules/main.xsd";

#[derive(Default)]
struct Loader {
    resources: HashMap<String, Vec<u8>>,
    requested: Vec<String>,
    fail_at_eof: bool,
    closed: Arc<AtomicUsize>,
}

impl Loader {
    fn with(url: &str, text: impl AsRef<[u8]>) -> Self {
        let mut loader = Self::default();
        loader.resources.insert(url.into(), text.as_ref().into());
        loader
    }
}

struct TestReader {
    data: Cursor<Vec<u8>>,
    fail_at_eof: bool,
    closed: Arc<AtomicUsize>,
}
impl Read for TestReader {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        if self.fail_at_eof && self.data.position() == self.data.get_ref().len() as u64 {
            return Err(io::Error::other("Fixture identity changed at EOF"));
        }
        self.data.read(buffer)
    }
}
impl Drop for TestReader {
    fn drop(&mut self) {
        self.closed.fetch_add(1, Ordering::SeqCst);
    }
}
impl ResourceLoader for Loader {
    fn load(&mut self, request: ResourceRequest) -> Result<LoadedResource, ResourceFailure> {
        self.requested.push(request.url.clone());
        let Some(bytes) = self.resources.get(&request.url) else {
            return Err(ResourceFailure {
                url: request.url,
                code: "unauthorized".into(),
            });
        };
        Ok(LoadedResource {
            final_uri: request.url,
            reader: Box::new(TestReader {
                data: Cursor::new(bytes.clone()),
                fail_at_eof: self.fail_at_eof,
                closed: self.closed.clone(),
            }),
        })
    }
}
fn run(mode: EngineMode, text: &str, rule: Option<&str>, loader: &mut Loader) -> EngineResult {
    validate(
        &EngineInput {
            mode,
            text,
            document_uri: DOCUMENT,
            rule_uri: rule,
        },
        loader,
    )
}

#[test]
fn xml_engine_syntax_uses_utf8_snapshot_without_changing_input() {
    let source = "<?xml version='1.0' encoding='UTF-16'?><根>中文😀</根>";
    let mut loader = Loader::default();
    let result = run(EngineMode::Syntax, source, None, &mut loader);
    assert!(result.valid, "{result:?}");
    assert!(source.contains("UTF-16"));
    assert!(loader.requested.is_empty());
    let invalid = run(EngineMode::Syntax, "<r>\n😀<q:a/></r>", None, &mut loader);
    assert!(!invalid.valid);
    assert!(invalid
        .issues
        .iter()
        .any(|issue| issue.is_document && issue.line == 2));
}

#[test]
fn xml_engine_document_columns_are_utf16_and_crlf_counts_once() {
    assert_eq!(
        serde_json::to_value(EngineMode::DeclaredDTD).unwrap(),
        "declaredDTD"
    );
    let mut issues = vec![
        EngineIssue {
            line: 3,
            column: 3,
            message: String::new(),
            file: String::new(),
            is_document: true,
        },
        EngineIssue {
            line: 2,
            column: 3,
            message: String::new(),
            file: String::new(),
            is_document: true,
        },
    ];
    encoding::normalize_columns("x\r\n😀a\r😀b\n", &mut issues);
    assert_eq!(issues[0].column, 4);
    assert_eq!(issues[1].column, 4);
    assert_eq!(
        encoding::utf8_snapshot("<?xml version='1.0' encoding='ASCII'?>x"),
        "<?xml version='1.0' encoding=\"UTF-8\"?>x"
    );
    assert_eq!(
        encoding::utf8_snapshot("<?xml-stylesheet encoding='ASCII'?>x"),
        "<?xml-stylesheet encoding='ASCII'?>x"
    );
}

#[test]
fn xml_engine_declared_internal_dtd_checks_actual_content() {
    let mut loader = Loader::default();
    let declaration = "<!DOCTYPE r [<!ELEMENT r (a)><!ELEMENT a EMPTY>]>";
    let valid = run(
        EngineMode::DeclaredDTD,
        &format!("{declaration}<r><a/></r>"),
        None,
        &mut loader,
    );
    assert!(valid.valid, "{valid:?}");
    let invalid = run(
        EngineMode::DeclaredDTD,
        &format!("{declaration}<r/>"),
        None,
        &mut loader,
    );
    assert!(!invalid.valid);
    assert!(!invalid.issues.is_empty());
    assert!(loader.requested.is_empty());
}

#[test]
fn xml_engine_declared_external_dtd_and_parameter_entities_use_only_loader() {
    let mut loader = Loader::with(RULE_DTD, "<!ENTITY % parts SYSTEM 'parts.dtd'>%parts;");
    loader.resources.insert(
        "file:///rules/parts.dtd".into(),
        b"<!ELEMENT r (#PCDATA)>".to_vec(),
    );
    let result = run(
        EngineMode::DeclaredDTD,
        "<!DOCTYPE r SYSTEM 'main.dtd'><r>中文</r>",
        None,
        &mut loader,
    );
    assert!(result.valid, "{result:?}");
    assert!(loader.requested.iter().any(|uri| uri == RULE_DTD));
    assert!(loader
        .requested
        .iter()
        .any(|uri| uri == "file:///rules/parts.dtd"));
    assert_eq!(loader.closed.load(Ordering::SeqCst), 2);
}

#[test]
fn xml_engine_separate_dtd_validates_without_document_doctype() {
    let mut loader = Loader::with(RULE_DTD, "<!ELEMENT r (a)><!ELEMENT a EMPTY>");
    let valid = run(EngineMode::Dtd, "<r><a/></r>", Some(RULE_DTD), &mut loader);
    assert!(valid.valid, "{valid:?}");
    let invalid = run(EngineMode::Dtd, "<r/>", Some(RULE_DTD), &mut loader);
    assert!(!invalid.valid);
    assert!(invalid.issues.iter().any(|issue| issue.is_document));
}

#[test]
fn xml_engine_xsd_include_and_facets_are_full_schema_validation() {
    let mut loader = Loader::with(
        RULE_XSD,
        r#"<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
<xs:include schemaLocation="parts.xsd"/><xs:element name="r" type="ShortWord"/></xs:schema>"#,
    );
    loader.resources.insert(
        "file:///rules/parts.xsd".into(),
        br#"<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
<xs:simpleType name="ShortWord"><xs:restriction base="xs:string"><xs:pattern value="[a-z]{2}"/>
</xs:restriction></xs:simpleType></xs:schema>"#
            .to_vec(),
    );
    let valid = run(EngineMode::Xsd, "<r>ab</r>", Some(RULE_XSD), &mut loader);
    assert!(valid.valid, "{valid:?}");
    assert!(loader
        .requested
        .iter()
        .any(|uri| uri.ends_with("parts.xsd")));
    let invalid = run(EngineMode::Xsd, "<r>A</r>", Some(RULE_XSD), &mut loader);
    assert!(!invalid.valid);
    assert!(invalid.issues.iter().any(|issue| issue.is_document));
}

#[test]
fn xml_engine_schema_errors_are_not_document_markers_and_optional_missing_import_is_not_success() {
    let mut loader = Loader::with(
        RULE_XSD,
        r#"<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
<xs:element name="r" type="xs:MissingType"/></xs:schema>"#,
    );
    let invalid = run(EngineMode::Xsd, "<r/>", Some(RULE_XSD), &mut loader);
    assert!(!invalid.valid);
    assert!(invalid
        .issues
        .iter()
        .any(|issue| !issue.is_document && issue.file == "main.xsd"));
    loader.resources.insert(RULE_XSD.into(), br#"<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
<xs:import namespace="urn:optional" schemaLocation="missing.xsd"/><xs:element name="r"/></xs:schema>"#.to_vec());
    let missing = run(EngineMode::Xsd, "<r/>", Some(RULE_XSD), &mut loader);
    assert!(!missing.valid);
    assert!(missing
        .unreadable_resources
        .iter()
        .any(|failure| failure.url.ends_with("missing.xsd")));
}

#[test]
fn xml_engine_cannot_fall_back_to_real_files_or_network() {
    use std::io::Write;
    let mut file = tempfile::NamedTempFile::new().unwrap();
    file.write_all(b"<!ELEMENT r EMPTY>").unwrap();
    let uri = reqwest::Url::from_file_path(file.path())
        .unwrap()
        .to_string();
    let mut loader = Loader::default();
    let source = format!("<!DOCTYPE r SYSTEM '{uri}'><r/>");
    let result = run(EngineMode::DeclaredDTD, &source, None, &mut loader);
    assert!(!result.valid, "C must not open a file rejected by Rust");
    assert_eq!(result.unreadable_resources[0].code, "unauthorized");
    let network = run(
        EngineMode::DeclaredDTD,
        "<!DOCTYPE r SYSTEM 'https://example.invalid/main.dtd'><r/>",
        None,
        &mut loader,
    );
    assert!(!network.valid);
    assert!(loader
        .requested
        .iter()
        .any(|uri| uri.starts_with("https://")));
}

#[test]
fn xml_engine_read_failure_at_eof_cannot_be_reported_as_valid() {
    let mut loader = Loader::with(RULE_DTD, "<!ELEMENT r EMPTY>");
    loader.fail_at_eof = true;
    let result = run(EngineMode::Dtd, "<r/>", Some(RULE_DTD), &mut loader);
    assert!(!result.valid);
    assert!(result
        .unreadable_resources
        .iter()
        .any(|failure| failure.code == "read_failed"));
    assert_eq!(loader.closed.load(Ordering::SeqCst), 1);
}

#[test]
fn xml_engine_top_rule_limit_does_not_shrink_referenced_resources() {
    let big_rule = format!("<!--{}--><!ELEMENT r EMPTY>", "x".repeat(MAX_RULE_BYTES));
    let mut loader = Loader::with(RULE_DTD, &big_rule);
    let too_large = run(EngineMode::Dtd, "<r/>", Some(RULE_DTD), &mut loader);
    assert_eq!(too_large.error_code.as_deref(), Some("rule_too_large"));
    loader.resources.insert(
        RULE_DTD.into(),
        b"<!ENTITY % parts SYSTEM 'parts.dtd'>%parts;".to_vec(),
    );
    loader
        .resources
        .insert("file:///rules/parts.dtd".into(), big_rule.into_bytes());
    let referenced = run(EngineMode::Dtd, "<r/>", Some(RULE_DTD), &mut loader);
    assert!(referenced.valid, "{referenced:?}");
}

#[test]
fn xml_engine_diagnostic_limits_include_messages_after_first_hundred() {
    let mut loader = Loader::default();
    let source = format!(
        "<!DOCTYPE r [<!ELEMENT r ANY>]><r>{}</r>",
        "<unknown/>".repeat(120)
    );
    let result = run(EngineMode::DeclaredDTD, &source, None, &mut loader);
    assert!(!result.valid);
    assert_eq!(result.issues.len(), MAX_ISSUES);
    let name = "m".repeat(4000);
    let source = format!(
        "<!DOCTYPE r [<!ELEMENT r ANY>]><r>{}</r>",
        format!("<{name}/>").repeat(120)
    );
    let capped = run(EngineMode::DeclaredDTD, &source, None, &mut loader);
    assert_eq!(capped.error_code.as_deref(), Some("too_many_errors"));
    assert!(serde_json::to_vec(&capped).unwrap().len() <= MAX_DIAGNOSTIC_BYTES);
}

#[test]
fn xml_engine_document_limit_and_real_library_allocation_cap_are_explicit() {
    let mut loader = Loader::default();
    let large = "x".repeat(MAX_DOCUMENT_BYTES + 1);
    let rejected = run(EngineMode::Syntax, &large, None, &mut loader);
    assert_eq!(rejected.error_code.as_deref(), Some("too_large"));
    assert!(loader.requested.is_empty());
    let many_nodes = format!("<r>{}</r>", "<a/>".repeat(1_300_000));
    assert!(many_nodes.len() < MAX_DOCUMENT_BYTES);
    let capped = run(EngineMode::Syntax, &many_nodes, None, &mut loader);
    assert_eq!(
        capped.error_code.as_deref(),
        Some("memory_cap"),
        "{capped:?}"
    );
    // Allocation failure must not poison a later serialized run in native tests.
    assert!(run(EngineMode::Syntax, "<r/>", None, &mut loader).valid);
}
