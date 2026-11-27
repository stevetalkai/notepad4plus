//! Read-only native check tool, using the exact worker and engine source.
#[path = "xml_validation/core.rs"]
mod xml_validation;

use serde::Deserialize;
use std::{
    io::{self, Read},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};
use xml_validation::{
    engine::{EngineMode, EngineResult},
    protocol::WorkerRequest,
    resources,
};

// Cargo applies package native-library declarations primarily to its library;
// this standalone example includes the source directly, so name its C libraries.
#[link(name = "notepad_xml_bridge", kind = "static")]
extern "C" {}
#[cfg(not(target_env = "msvc"))]
#[link(name = "xml2", kind = "static")]
extern "C" {}
#[cfg(target_env = "msvc")]
#[link(name = "libxml2", kind = "static")]
extern "C" {}
#[cfg(windows)]
#[link(name = "icu")]
#[link(name = "bcrypt")]
extern "C" {}
#[cfg(target_os = "macos")]
#[link(name = "iconv")]
extern "C" {}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Input {
    text: String,
    mode: EngineMode,
    rule_path: Option<PathBuf>,
    base_path: Option<PathBuf>,
    #[serde(default)]
    directory_paths: Vec<PathBuf>,
    cancel_after_ms: Option<u64>,
    #[cfg(unix)]
    #[serde(default)]
    stop_worker_on_spawn: bool,
}

fn validate(input: Input) -> EngineResult {
    let rule = match input
        .rule_path
        .as_deref()
        .map(resources::grant_file)
        .transpose()
    {
        Ok(value) => value,
        Err(_) => return EngineResult::failure("read_failed"),
    };
    let base = match input
        .base_path
        .as_deref()
        .map(resources::grant_directory)
        .transpose()
    {
        Ok(value) => value,
        Err(_) => return EngineResult::failure("read_failed"),
    };
    let directories = match input
        .directory_paths
        .iter()
        .map(|path| resources::grant_directory(path))
        .collect()
    {
        Ok(value) => value,
        Err(_) => return EngineResult::failure("read_failed"),
    };
    let cancel = Arc::new(AtomicBool::new(false));
    let mut timer = None;
    let mut on_spawn = |pid| {
        eprintln!("xml-child-pid:{pid}");
        // Only this check tool can pause its own just-created child. This
        // deterministically exercises the real parent's ten-second deadline.
        #[cfg(unix)]
        if input.stop_worker_on_spawn {
            assert_eq!(unsafe { libc::kill(pid as libc::pid_t, libc::SIGSTOP) }, 0);
        }
        timer = input.cancel_after_ms.map(|delay| {
            let flag = Arc::clone(&cancel);
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(delay));
                flag.store(true, Ordering::Release);
            })
        });
    };
    let request = WorkerRequest {
        run_id: uuid::Uuid::new_v4().to_string(),
        text: input.text,
        mode: input.mode,
        rule,
        base,
        directories,
    };
    let result =
        xml_validation::process::execute_with_spawn_observer(request, &cancel, &mut on_spawn);
    if let Some(timer) = timer {
        let _ = timer.join();
    }
    result
}

fn main() {
    if let Some(code) = xml_validation::worker_entry() {
        std::process::exit(code);
    }
    let mut source = Vec::new();
    let result = if io::stdin()
        .lock()
        .take(128 * 1024 * 1024 + 1)
        .read_to_end(&mut source)
        .is_err()
        || source.len() > 128 * 1024 * 1024
    {
        EngineResult::failure("worker_protocol")
    } else {
        match serde_json::from_slice(&source) {
            Ok(input) => validate(input),
            Err(_) => EngineResult::failure("worker_protocol"),
        }
    };
    println!(
        "{}",
        serde_json::to_string(&result).expect("XML result serialization")
    );
}
