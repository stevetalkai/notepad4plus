use std::sync::LazyLock;

use regex::Regex;
use unicode_segmentation::UnicodeSegmentation;

use super::protocol::ScriptError;

// Fixed main ScriptSandbox.swift:497-522. The order determines the first
// reported capability when several patterns appear in one script.
static CAPABILITIES: LazyLock<[(Regex, &str); 13]> = LazyLock::new(|| {
    [
        (r"\bfetch\s*\(", "网络请求 fetch"),
        (r"\bXMLHttpRequest\b", "网络请求 XMLHttpRequest"),
        (r"\bWebSocket\b", "网络请求 WebSocket"),
        (r"\bEventSource\b", "网络请求 EventSource"),
        (r"\bimport\s*\(", "动态模块加载 import"),
        (r"\bimportScripts\s*\(", "动态模块加载 importScripts"),
        (r"\brequire\s*\(", "动态模块加载 require"),
        (r"\bFileManager\b", "文件系统 FileManager"),
        (r"\bURLSession\b", "网络接口 URLSession"),
        (r"\bProcess\s*\(", "外部进程 Process"),
        (r"\bNSTask\b", "外部进程 NSTask"),
        (r"/bin/", "系统命令路径 /bin/"),
        (r"\bshell\b", "系统命令解释器 shell"),
    ]
    .map(|(pattern, capability)| {
        (
            Regex::new(&format!("(?i){pattern}")).expect("fixed capability pattern"),
            capability,
        )
    })
});

static LOOPS: LazyLock<[(Regex, &str); 3]> = LazyLock::new(|| {
    [
        (r"\bfor\s*\(", "for 循环"),
        (r"\bwhile\s*\(", "while 循环"),
        (r"\bdo\s*\{", "do-while 循环"),
    ]
    .map(|(pattern, syntax)| {
        (
            Regex::new(&format!("(?i){pattern}")).expect("fixed loop pattern"),
            syntax,
        )
    })
});

pub(super) fn validate_source(source: &str) -> Result<(), ScriptError> {
    let stripped = stripped_source(source);
    for (pattern, capability) in CAPABILITIES.iter() {
        if pattern.is_match(&stripped) {
            return Err(ScriptError::new(
                "scriptRestrictedCapability",
                format!("脚本使用了受限能力：{capability}。"),
            ));
        }
    }
    // Main always scans the unmasked source here. Its comment/string false
    // positives are part of the existing protocol, not an App Store toggle.
    for (pattern, syntax) in LOOPS.iter() {
        if pattern.is_match(source) {
            return Err(ScriptError::new(
                "scriptUnsupportedSyntax",
                format!("脚本包含不支持的语法：{syntax}。"),
            ));
        }
    }
    Ok(())
}

#[derive(Clone, Copy)]
enum ScanMode {
    Code,
    LineComment,
    BlockComment,
    SingleQuoted,
    DoubleQuoted,
    Template,
}

// This deliberately follows main's single depth counter and scan modes,
// rather than introducing a different JavaScript parser. Swift iterates
// Character, so delimiters with combining marks are not standalone quotes.
fn stripped_source(source: &str) -> String {
    let mut output = String::with_capacity(source.len());
    let mut characters = source.graphemes(true).peekable();
    let mut mode = ScanMode::Code;
    let mut escaped = false;
    let mut template_depth = 0usize;
    while let Some(character) = characters.next() {
        let next = characters.peek().copied();
        match mode {
            ScanMode::Code => {
                if template_depth > 0 {
                    if character == "{" {
                        output.push_str(character);
                        template_depth += 1;
                        continue;
                    }
                    if character == "}" {
                        placeholder(&mut output, character);
                        template_depth -= 1;
                        if template_depth == 0 {
                            mode = ScanMode::Template;
                        }
                        continue;
                    }
                }
                if character == "/" && matches!(next, Some("/" | "*")) {
                    output.push_str("  ");
                    characters.next();
                    mode = if next == Some("/") {
                        ScanMode::LineComment
                    } else {
                        ScanMode::BlockComment
                    };
                    continue;
                }
                match character {
                    "'" | "\"" | "`" => {
                        placeholder(&mut output, character);
                        mode = match character {
                            "'" => ScanMode::SingleQuoted,
                            "\"" => ScanMode::DoubleQuoted,
                            _ => ScanMode::Template,
                        };
                        escaped = false;
                    }
                    _ => output.push_str(character),
                }
            }
            ScanMode::LineComment => {
                placeholder(&mut output, character);
                if character == "\n" {
                    mode = ScanMode::Code;
                }
            }
            ScanMode::BlockComment => {
                if character == "*" && next == Some("/") {
                    output.push_str("  ");
                    characters.next();
                    mode = ScanMode::Code;
                    continue;
                }
                placeholder(&mut output, character);
            }
            ScanMode::SingleQuoted | ScanMode::DoubleQuoted => {
                placeholder(&mut output, character);
                if escaped {
                    escaped = false;
                } else if character == "\\" {
                    escaped = true;
                } else if matches!(mode, ScanMode::SingleQuoted) && character == "'"
                    || matches!(mode, ScanMode::DoubleQuoted) && character == "\""
                {
                    mode = ScanMode::Code;
                }
            }
            ScanMode::Template => {
                if escaped {
                    placeholder(&mut output, character);
                    escaped = false;
                } else if character == "\\" {
                    placeholder(&mut output, character);
                    escaped = true;
                } else if character == "$" && next == Some("{") {
                    output.push_str("  ");
                    characters.next();
                    mode = ScanMode::Code;
                    template_depth += 1;
                    continue;
                } else if character == "`" {
                    placeholder(&mut output, character);
                    mode = ScanMode::Code;
                } else {
                    placeholder(&mut output, character);
                }
            }
        }
    }
    output
}

fn placeholder(output: &mut String, character: &str) {
    output.push(if character == "\n" { '\n' } else { ' ' });
}

#[cfg(test)]
#[path = "source_scan_tests.rs"]
mod tests;
