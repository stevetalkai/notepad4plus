// Every registered command must be declared for permission generation and
// allowed by a capability; otherwise the app refuses it at runtime while all
// unit tests still pass.
use std::collections::BTreeSet;

fn registered() -> BTreeSet<String> {
    let source = include_str!("lib.rs");
    let start = source.find("generate_handler![").expect("handler list");
    let end = start + source[start..].find("])").expect("handler list end");
    source[start..end]
        .split(',')
        .filter_map(|item| {
            item.trim()
                .rsplit("::")
                .next()
                .map(str::trim)
                .map(str::to_string)
        })
        .filter(|name| {
            !name.is_empty()
                && name
                    .chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
        })
        .collect()
}

#[test]
fn every_registered_command_is_declared_and_allowed() {
    let commands = registered();
    assert!(commands.len() > 100, "{}", commands.len());
    let manifest = include_str!("../app_commands.rs");
    let capabilities = [
        include_str!("../capabilities/main.json"),
        include_str!("../capabilities/script.json"),
    ]
    .concat();
    let missing: Vec<_> = commands
        .iter()
        .filter(|name| {
            !manifest.contains(&format!("\"{name}\""))
                || !capabilities.contains(&format!("\"allow-{}\"", name.replace('_', "-")))
        })
        .collect();
    assert!(
        missing.is_empty(),
        "commands without manifest or capability: {missing:?}"
    );
}
