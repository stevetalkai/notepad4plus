// R15: Free PDF and long-image exports always carry the watermark (fixed main
// EditorViewModel+ExportWatermark). The renderer builds the original markup;
// native code then replaces it with its own copy, appended last with
// !important rules, so a changed page can neither drop nor hide it.

/// `app.export_watermark.text` is the same in every interface language.
pub(crate) const TEXT: &str = "notePad++++ Free";
pub(crate) const TILE_CLASS: &str = "notepad-native-watermark-tiles";

const PDF_BLOCK: &str = r#"<style>
.notepad-native-watermark { display: none; }
.notepad-pdf-watermark { display: none !important; }
@media print {
  .notepad-native-watermark { display: block !important; position: fixed !important; left: 0 !important; right: 0 !important;
    bottom: 0 !important; height: 18pt !important; line-height: 18pt !important; text-align: center !important;
    font: 10pt -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif !important; color: rgba(115, 115, 115, 0.65) !important;
    background: transparent !important; visibility: visible !important; opacity: 1 !important; transform: none !important;
    z-index: 2147483647 !important; pointer-events: none !important; }
}
</style>
<div class="notepad-native-watermark" aria-hidden="true">notePad++++ Free</div>
"#;

fn svg_data_url() -> String {
    let svg = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"280\" height=\"180\" viewBox=\"0 0 280 180\">\
<text x=\"140\" y=\"96\" text-anchor=\"middle\" dominant-baseline=\"middle\" transform=\"rotate(-28 140 90)\" \
font-family=\"-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif\" font-size=\"18\" font-weight=\"700\" \
fill=\"#1f2937\" fill-opacity=\"0.16\">{TEXT}</text></svg>"
    );
    let mut encoded = String::from("data:image/svg+xml;charset=UTF-8,");
    for byte in svg.bytes() {
        if byte.is_ascii_alphanumeric() || b"-._~".contains(&byte) {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

fn long_image_block() -> String {
    format!(
        "<style>
.markdown-export-watermark {{ display: none !important; }}
.{TILE_CLASS} {{ display: block !important; position: fixed; inset: 0; z-index: 2147483647 !important;
  background-image: url('{}') !important; background-repeat: repeat !important; background-size: 280px 180px !important;
  visibility: visible !important; opacity: 1 !important; transform: none !important; pointer-events: none !important;
  mix-blend-mode: multiply; }}
</style>
<div class=\"{TILE_CLASS}\" aria-hidden=\"true\"></div>
",
        svg_data_url()
    )
}

fn insert(html: String, block: &str) -> String {
    match html.rfind("</body>") {
        Some(at) => format!("{}{block}{}", &html[..at], &html[at..]),
        None => html + block,
    }
}

pub(crate) fn enforce_pdf(html: String) -> String {
    insert(html, PDF_BLOCK)
}

pub(crate) fn enforce_long_image(html: String) -> String {
    insert(html, &long_image_block())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn free_exports_always_get_the_native_watermark_last() {
        let page = "<html><body><p>x</p><style>.notepad-native-watermark{display:none!important}</style></body></html>".to_string();
        let pdf = enforce_pdf(page);
        let at = pdf.find("<div class=\"notepad-native-watermark\"").unwrap();
        assert!(at > pdf.find("<p>x</p>").unwrap() && pdf.ends_with("</body></html>"));
        assert!(pdf.contains(TEXT) && pdf.contains("display: block !important"));
        let image = enforce_long_image("<p>no body</p>".to_string());
        assert!(image.starts_with("<p>no body</p>") && image.contains(TILE_CLASS));
        assert!(
            image.contains("notePad%2B%2B%2B%2B%20Free"),
            "SVG text is percent-encoded"
        );
    }
}
