//! Synchronous, panic-contained Rust callbacks. All resource reads are delegated to
//! the worker's controlled loader; neither C nor this module reconstructs a path.
use super::{
    encoding, ffi, EngineInput, EngineIssue, EngineMode, EngineResult, ResourceFailure,
    ResourceLoader, ResourceRequest, MAX_DIAGNOSTIC_BYTES, MAX_DOCUMENT_BYTES, MAX_ISSUES,
    MAX_RULE_BYTES,
};
use std::{
    collections::HashMap,
    ffi::{c_char, c_int, c_void, CStr, CString},
    io::{self, Read},
    panic::{catch_unwind, AssertUnwindSafe},
    ptr,
    sync::Mutex,
};

static ENGINE_LOCK: Mutex<()> = Mutex::new(());

struct Reader {
    reader: Box<dyn Read>,
    uri: CString,
    bytes: usize,
    top_rule: bool,
    failed: bool,
}

struct Run<'a> {
    loader: &'a mut dyn ResourceLoader,
    readers: HashMap<usize, Reader>,
    next_reader: usize,
    issues: Vec<EngineIssue>,
    failures: Vec<ResourceFailure>,
    resource_failed: bool,
    rule_too_large: bool,
    panicked: bool,
}

impl Run<'_> {
    fn failure(&mut self, failure: ResourceFailure) {
        self.resource_failed = true;
        if self.failures.len() < 20 && !self.failures.iter().any(|f| f.url == failure.url) {
            self.failures.push(failure);
        }
    }

    fn reader_failure(&mut self, reader: &Reader) {
        self.failure(ResourceFailure {
            url: reader.uri.to_string_lossy().into_owned(),
            code: if reader.top_rule && reader.bytes > MAX_RULE_BYTES {
                "rule_too_large"
            } else {
                "read_failed"
            }
            .into(),
        });
    }
}

pub(super) fn validate(input: &EngineInput<'_>, loader: &mut dyn ResourceLoader) -> EngineResult {
    if input.text.len() > MAX_DOCUMENT_BYTES {
        return EngineResult::failure("too_large");
    }
    if matches!(input.mode, EngineMode::Xsd | EngineMode::Dtd) && input.rule_uri.is_none() {
        return EngineResult::failure("choose_rule");
    }
    let Some(document_uri) = uri_string(input.document_uri) else {
        return EngineResult::failure("unavailable");
    };
    let rule_uri = match input.rule_uri {
        Some(uri) => match uri_string(uri) {
            Some(uri) => Some(uri),
            None => return EngineResult::failure("unavailable"),
        },
        None => None,
    };
    let source = encoding::utf8_snapshot(input.text);
    // Allocation hooks and libxml global error handlers are serialized in native
    // tests. Production invokes this in one fresh dedicated worker per run.
    let Ok(_guard) = ENGINE_LOCK.lock() else {
        return EngineResult::failure("unavailable");
    };
    let mut run = Run {
        loader,
        readers: HashMap::new(),
        next_reader: 1,
        issues: Vec::new(),
        failures: Vec::new(),
        resource_failed: false,
        rule_too_large: false,
        panicked: false,
    };
    let request = ffi::Input {
        text: source.as_ptr(),
        text_length: source.len(),
        document_uri: document_uri.as_ptr(),
        rule_uri: rule_uri.as_ref().map_or(ptr::null(), |uri| uri.as_ptr()),
        mode: match input.mode {
            EngineMode::Syntax => 0,
            EngineMode::DeclaredDTD => 1,
            EngineMode::Xsd => 2,
            EngineMode::Dtd => 3,
        },
    };
    let callbacks = ffi::Callbacks {
        open,
        read,
        close,
        issue,
    };
    // SAFETY: all strings, callbacks, request and Run remain alive until the
    // synchronous C call has freed every parser/input. Callbacks never unwind.
    let status = unsafe {
        ffi::np_xml_validate(
            &request,
            &callbacks,
            &mut run as *mut Run<'_> as *mut c_void,
        )
    };
    // Defensive cleanup if an upstream input-ownership change fails to close IO.
    let remaining: Vec<_> = run.readers.keys().copied().collect();
    for handle in remaining {
        close_reader(&mut run, handle);
    }
    let error = if run.panicked {
        Some("unavailable")
    } else if status == 2 {
        Some("memory_cap")
    } else if status == 3 {
        Some("too_many_errors")
    } else if run.rule_too_large {
        Some("rule_too_large")
    } else if status == 4 {
        Some("unavailable")
    } else if run.resource_failed && run.issues.is_empty() {
        Some("read_failed")
    } else {
        None
    };
    encoding::normalize_columns(&source, &mut run.issues);
    let result = EngineResult {
        valid: status == 0 && !run.resource_failed && error.is_none(),
        issues: run.issues,
        error_code: error.map(str::to_owned),
        unreadable_resources: run.failures,
    };
    // JSON escaping and the worker envelope also consume the original 256KiB
    // output budget. Never allow many tiny errors or long paths to evade it.
    match serde_json::to_vec(&result) {
        Ok(bytes) if bytes.len() <= MAX_DIAGNOSTIC_BYTES.saturating_sub(1024) => result,
        _ => EngineResult::failure("too_many_errors"),
    }
}

fn uri_string(value: &str) -> Option<CString> {
    if value.is_empty() || value.len() > MAX_DIAGNOSTIC_BYTES {
        return None;
    }
    CString::new(value).ok()
}

unsafe fn c_text<'a>(value: *const c_char) -> Option<&'a str> {
    if value.is_null() {
        return None;
    }
    // SAFETY: C only supplies NUL-terminated strings valid for this callback.
    unsafe { CStr::from_ptr(value) }.to_str().ok()
}

unsafe extern "C" fn open(
    user: *mut c_void,
    url: *const c_char,
    public_id: *const c_char,
    resource_type: c_int,
    flags: c_int,
    top_rule: c_int,
    final_uri: *mut *const c_char,
) -> *mut c_void {
    // SAFETY: bridge always passes the live Run and writable out pointer.
    let run = unsafe { &mut *(user as *mut Run<'_>) };
    let outcome = catch_unwind(AssertUnwindSafe(|| {
        let Some(url) = (unsafe { c_text(url) }) else {
            return ptr::null_mut();
        };
        let request = ResourceRequest {
            url: url.to_owned(),
            public_id: unsafe { c_text(public_id) }.map(str::to_owned),
            resource_type,
            flags,
        };
        let loaded = match run.loader.load(request) {
            Ok(resource) => resource,
            Err(failure) => {
                run.failure(failure);
                return ptr::null_mut();
            }
        };
        let Some(uri) = uri_string(&loaded.final_uri) else {
            run.failure(ResourceFailure {
                url: url.into(),
                code: "read_failed".into(),
            });
            return ptr::null_mut();
        };
        let handle = run.next_reader;
        let Some(next) = handle.checked_add(1) else {
            run.panicked = true;
            return ptr::null_mut();
        };
        run.next_reader = next;
        // CString's allocation stays fixed even if the HashMap moves Reader.
        unsafe {
            *final_uri = uri.as_ptr();
        }
        run.readers.insert(
            handle,
            Reader {
                reader: loaded.reader,
                uri,
                bytes: 0,
                top_rule: top_rule != 0,
                failed: false,
            },
        );
        handle as *mut c_void
    }));
    match outcome {
        Ok(value) => value,
        Err(_) => {
            run.panicked = true;
            ptr::null_mut()
        }
    }
}

fn read_checked(reader: &mut Reader, buffer: &mut [u8]) -> io::Result<usize> {
    let length = if reader.top_rule {
        buffer.len().min(
            MAX_RULE_BYTES
                .saturating_sub(reader.bytes)
                .saturating_add(1),
        )
    } else {
        buffer.len()
    };
    loop {
        match reader.reader.read(&mut buffer[..length]) {
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            result => {
                let count = result?;
                if count > length {
                    return Err(io::Error::other("Invalid resource read length"));
                }
                reader.bytes = reader
                    .bytes
                    .checked_add(count)
                    .ok_or_else(|| io::Error::other("Resource length overflow"))?;
                if reader.top_rule && reader.bytes > MAX_RULE_BYTES {
                    return Err(io::Error::other("Top-level rule exceeds its limit"));
                }
                return Ok(count);
            }
        }
    }
}

unsafe extern "C" fn read(
    user: *mut c_void,
    handle: *mut c_void,
    buffer: *mut u8,
    length: c_int,
) -> c_int {
    let run = unsafe { &mut *(user as *mut Run<'_>) };
    let outcome = catch_unwind(AssertUnwindSafe(|| {
        if length <= 0 {
            return 0;
        }
        let Some(mut reader) = run.readers.remove(&(handle as usize)) else {
            return -1;
        };
        let bytes = unsafe { std::slice::from_raw_parts_mut(buffer, length as usize) };
        let result = if reader.failed {
            Err(io::Error::other("Resource previously failed"))
        } else {
            read_checked(&mut reader, bytes)
        };
        let count = match result {
            Ok(count) => count as c_int,
            Err(_) => {
                reader.failed = true;
                run.rule_too_large |= reader.top_rule && reader.bytes > MAX_RULE_BYTES;
                run.reader_failure(&reader);
                -1
            }
        };
        run.readers.insert(handle as usize, reader);
        count
    }));
    match outcome {
        Ok(value) => value,
        Err(_) => {
            run.panicked = true;
            -1
        }
    }
}

fn close_reader(run: &mut Run<'_>, handle: usize) -> c_int {
    let Some(mut reader) = run.readers.remove(&handle) else {
        return 0;
    };
    // EOF is required for the controlled reader's final identity/metadata check.
    // It also catches a >5MiB top-level rule even when malformed XML stops early.
    let mut buffer = [0_u8; 8192];
    while !reader.failed {
        match read_checked(&mut reader, &mut buffer) {
            Ok(0) => break,
            Ok(_) => {}
            Err(_) => {
                reader.failed = true;
                run.rule_too_large |= reader.top_rule && reader.bytes > MAX_RULE_BYTES;
                run.reader_failure(&reader);
            }
        }
    }
    if reader.failed {
        -1
    } else {
        0
    }
}

unsafe extern "C" fn close(user: *mut c_void, handle: *mut c_void) -> c_int {
    let run = unsafe { &mut *(user as *mut Run<'_>) };
    match catch_unwind(AssertUnwindSafe(|| close_reader(run, handle as usize))) {
        Ok(value) => value,
        Err(_) => {
            run.panicked = true;
            -1
        }
    }
}

unsafe extern "C" fn issue(user: *mut c_void, raw: *const ffi::Issue) {
    let run = unsafe { &mut *(user as *mut Run<'_>) };
    let outcome = catch_unwind(AssertUnwindSafe(|| {
        if run.issues.len() >= MAX_ISSUES {
            return;
        }
        let raw = unsafe { &*raw };
        let file = unsafe { c_text(raw.file) }.unwrap_or("");
        run.issues.push(EngineIssue {
            line: raw.line.max(1) as u32,
            column: raw.column.max(1) as u32,
            message: unsafe { c_text(raw.message) }
                .unwrap_or("")
                .trim_end()
                .to_owned(),
            file: display_file(file),
            is_document: raw.is_document != 0,
        });
    }));
    if outcome.is_err() {
        run.panicked = true;
    }
}

fn display_file(uri: &str) -> String {
    let name = uri.rsplit(['/', '\\']).next().unwrap_or(uri);
    let mut bytes = Vec::with_capacity(name.len());
    let raw = name.as_bytes();
    let mut index = 0;
    while index < raw.len() {
        if raw[index] == b'%' && index + 2 < raw.len() {
            let hex = |value: u8| (value as char).to_digit(16).map(|n| n as u8);
            if let (Some(high), Some(low)) = (hex(raw[index + 1]), hex(raw[index + 2])) {
                bytes.push(high * 16 + low);
                index += 3;
                continue;
            }
        }
        bytes.push(raw[index]);
        index += 1;
    }
    String::from_utf8_lossy(&bytes).into_owned()
}
