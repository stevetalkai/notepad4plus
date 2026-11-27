use crate::files::FileError;
use std::{
    ffi::{c_void, CStr},
    ptr::NonNull,
    sync::atomic::{AtomicBool, Ordering},
};

#[repr(C)]
#[derive(Default)]
struct ParseError {
    line: i32,
    offset: i32,
    pre: [u16; 16],
    post: [u16; 16],
}

mod api {
    use super::ParseError;
    include!(concat!(env!("OUT_DIR"), "/search_icu_api.rs"));
}

pub(super) fn escape_literal(text: &str) -> String {
    let mut pattern = String::new();
    for c in text.chars() {
        if "\\^$.*+?(){}[]|".contains(c) {
            pattern.push('\\');
        }
        pattern.push(c);
    }
    pattern
}

fn error(status: i32) -> FileError {
    // ICU's static error-name pointer is valid for the process lifetime.
    let detail = unsafe { CStr::from_ptr(api::error_name(status)) }.to_string_lossy();
    FileError::new("workspaceSearchRegex", detail)
}

unsafe extern "C" fn match_callback(context: *const c_void, _: i32) -> i8 {
    // Only installed during a synchronous operation. The borrowed AtomicBool
    // outlives every callback and is cleared before the operation returns.
    (!unsafe { &*context.cast::<AtomicBool>() }.load(Ordering::Acquire)) as i8
}
unsafe extern "C" fn find_callback(context: *const c_void, _: i64) -> i8 {
    unsafe { match_callback(context, 0) }
}

struct CallbackGuard {
    raw: NonNull<c_void>,
    active: bool,
}
impl CallbackGuard {
    fn clear(&self) -> i32 {
        let mut status = 0;
        let mut find_status = 0;
        unsafe {
            api::set_callback(self.raw.as_ptr(), None, std::ptr::null(), &mut status);
            api::set_find_callback(self.raw.as_ptr(), None, std::ptr::null(), &mut find_status);
        }
        if status > 0 {
            status
        } else {
            find_status
        }
    }
    fn finish(mut self) -> i32 {
        let status = self.clear();
        self.active = false;
        status
    }
}
impl Drop for CallbackGuard {
    fn drop(&mut self) {
        if self.active {
            self.clear();
        }
    }
}

pub(super) struct IcuRegex {
    raw: NonNull<c_void>,
    text: Vec<u16>,
}
// ICU regexes are not shared concurrently. The owning scanner/matcher moves
// between worker threads behind a Mutex; its text buffer moves with it.
unsafe impl Send for IcuRegex {}

impl IcuRegex {
    pub fn compile(pattern: &str, match_case: bool) -> Result<Self, FileError> {
        Self::compile_flags(pattern, match_case, true)
    }

    pub fn compile_filter(pattern: &str, match_case: bool) -> Result<Self, FileError> {
        Self::compile_flags(pattern, match_case, false)
    }

    fn compile_flags(pattern: &str, match_case: bool, multiline: bool) -> Result<Self, FileError> {
        let pattern = if pattern.is_empty() { "(?:)" } else { pattern };
        let pattern: Vec<u16> = pattern.encode_utf16().collect();
        let length = i32::try_from(pattern.len())
            .map_err(|_| FileError::new("workspaceSearchRegex", "pattern too large"))?;
        let mut status = 0;
        let mut parse = ParseError::default();
        // UREGEX_MULTILINE = 8, UREGEX_CASE_INSENSITIVE = 2, matching main's
        // NSRegularExpression anchorsMatchLines + optional caseInsensitive.
        let raw = unsafe {
            api::open(
                pattern.as_ptr(),
                length,
                (if multiline { 8 } else { 0 }) | if match_case { 0 } else { 2 },
                &mut parse,
                &mut status,
            )
        };
        if status > 0 {
            if !raw.is_null() {
                unsafe { api::close(raw) };
            }
            return Err(error(status));
        }
        let raw = NonNull::new(raw).ok_or_else(|| {
            FileError::new("workspaceSearchRegex", "ICU could not compile pattern")
        })?;
        Ok(Self {
            raw,
            text: Vec::new(),
        })
    }

    pub fn find_all(
        &mut self,
        text: &str,
        cancel: &AtomicBool,
    ) -> Result<Vec<(usize, usize)>, FileError> {
        let mut ranges = Vec::new();
        self.for_each_match(text, cancel, &[], |_, range, _| {
            ranges.push(range);
            Ok(())
        })?;
        Ok(ranges)
    }

    pub fn capture_group_count(&self) -> Result<usize, FileError> {
        let mut status = 0;
        let count = unsafe { api::group_count(self.raw.as_ptr(), &mut status) };
        if status > 0 {
            return Err(error(status));
        }
        usize::try_from(count)
            .map_err(|_| FileError::new("workspaceSearchRegex", "invalid capture group count"))
    }

    // Stream real ICU matches without retaining every range or copying capture
    // text. Only groups referenced by the replacement template are collected.
    // Ranges use UTF-16; an unmatched optional group is None.
    pub fn for_each_match(
        &mut self,
        text: &str,
        cancel: &AtomicBool,
        groups: &[usize],
        mut visit: impl FnMut(
            &[u16],
            (usize, usize),
            &[Option<(usize, usize)>],
        ) -> Result<(), FileError>,
    ) -> Result<usize, FileError> {
        if cancel.load(Ordering::Acquire) {
            return Err(FileError::new(
                "workspaceSearchCancelled",
                "search cancelled",
            ));
        }
        let mut next_text: Vec<u16> = text.encode_utf16().collect();
        let length = i32::try_from(next_text.len())
            .map_err(|_| FileError::new("workspaceSearchRegex", "text too large"))?;
        next_text.push(0);
        let mut status = 0;
        // ICU retains the UTF-16 text pointer; self.text owns it through the
        // operation and until the next setText or close. Empty Vec has a valid
        // non-null aligned pointer; ICU receives explicit zero length.
        unsafe {
            api::set_text(self.raw.as_ptr(), next_text.as_ptr(), length, &mut status);
        }
        if status > 0 {
            // A failed setText must not drop the old text retained by ICU.
            return Err(error(status));
        }
        self.text = next_text;
        // Clear both borrowed callback pointers on success, visitor errors and
        // unwinding, so a later use never accesses a previous AtomicBool.
        let callbacks = CallbackGuard {
            raw: self.raw,
            active: true,
        };
        unsafe {
            api::set_callback(
                self.raw.as_ptr(),
                Some(match_callback),
                (cancel as *const AtomicBool).cast(),
                &mut status,
            );
            api::set_find_callback(
                self.raw.as_ptr(),
                Some(find_callback),
                (cancel as *const AtomicBool).cast(),
                &mut status,
            );
        }
        let result = (|| {
            let mut count = 0usize;
            let mut captures = vec![None; groups.len()];
            while status <= 0
                && !cancel.load(Ordering::Acquire)
                && unsafe { api::find_next(self.raw.as_ptr(), &mut status) } != 0
            {
                let start = unsafe { api::start(self.raw.as_ptr(), 0, &mut status) };
                let end = unsafe { api::end(self.raw.as_ptr(), 0, &mut status) };
                if status > 0 {
                    break;
                }
                if start < 0 || end < start || end > length {
                    return Err(FileError::new(
                        "workspaceSearchRegex",
                        "invalid match range",
                    ));
                }
                for (slot, &group) in captures.iter_mut().zip(groups) {
                    let group = i32::try_from(group).map_err(|_| {
                        FileError::new("workspaceSearchRegex", "capture group too large")
                    })?;
                    let start = unsafe { api::start(self.raw.as_ptr(), group, &mut status) };
                    let end = unsafe { api::end(self.raw.as_ptr(), group, &mut status) };
                    if status > 0 {
                        return Err(error(status));
                    }
                    *slot = if start == -1 && end == -1 {
                        None
                    } else if start >= 0 && end >= start && end <= length {
                        Some((start as usize, end as usize))
                    } else {
                        return Err(FileError::new(
                            "workspaceSearchRegex",
                            "invalid capture range",
                        ));
                    };
                }
                if cancel.load(Ordering::Acquire) {
                    break;
                }
                visit(
                    &self.text[..length as usize],
                    (start as usize, end as usize),
                    &captures,
                )?;
                count = count.checked_add(1).ok_or_else(|| {
                    FileError::new("workspaceSearchRegex", "match count overflow")
                })?;
            }
            if status > 0 {
                return Err(error(status));
            }
            Ok(count)
        })();
        // Do not leave a borrowed cancellation pointer in the native handle.
        let cleanup = callbacks.finish();
        if cancel.load(Ordering::Acquire) {
            return Err(FileError::new(
                "workspaceSearchCancelled",
                "search cancelled",
            ));
        }
        if cleanup > 0 {
            return Err(error(cleanup));
        }
        result
    }

    pub fn with_text_tail(
        &self,
        start: usize,
        visit: impl FnOnce(&[u16]) -> Result<(), FileError>,
    ) -> Result<(), FileError> {
        let length =
            self.text.len().checked_sub(1).ok_or_else(|| {
                FileError::new("workspaceSearchRegex", "subject text not installed")
            })?;
        let tail = self
            .text
            .get(start..length)
            .ok_or_else(|| FileError::new("workspaceSearchRegex", "invalid text tail"))?;
        visit(tail)
    }

    #[cfg(test)]
    pub fn matches_entire(&mut self, text: &str, cancel: &AtomicBool) -> Result<bool, FileError> {
        let length = text.encode_utf16().count();
        Ok(self
            .find_all(text, cancel)?
            .iter()
            .any(|&(start, end)| start == 0 && end == length))
    }
}

impl Drop for IcuRegex {
    fn drop(&mut self) {
        unsafe { api::close(self.raw.as_ptr()) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_icu_preserves_lookaround_backreferences_and_unicode() {
        let cancel = AtomicBool::new(false);
        for (query, text, ranges) in [
            (r"(?<=😀)a(?=b)", "😀ab", vec![(2, 3)]),
            (r"(\w+) \1", "écho écho", vec![(0, 9)]),
            (r"\Q[a]\E", "[a]", vec![(0, 3)]),
            (r"\X", "e\u{301}😀", vec![(0, 2), (2, 4)]),
            (r"\p{L}+", "字母123", vec![(0, 2)]),
        ] {
            assert_eq!(
                IcuRegex::compile(query, true)
                    .unwrap()
                    .find_all(text, &cancel)
                    .unwrap(),
                ranges,
                "{query}"
            );
        }
    }
    #[test]
    fn zero_width_empty_unicode_case_and_entire_match_work() {
        let cancel = AtomicBool::new(false);
        assert_eq!(
            IcuRegex::compile("", true)
                .unwrap()
                .find_all("", &cancel)
                .unwrap(),
            vec![(0, 0)]
        );
        assert_eq!(
            IcuRegex::compile(r"(?=a)", true)
                .unwrap()
                .find_all("aa", &cancel)
                .unwrap(),
            vec![(0, 0), (1, 1)]
        );
        assert!(IcuRegex::compile("straße", false)
            .unwrap()
            .matches_entire("STRASSE", &cancel)
            .unwrap());
        assert!(!IcuRegex::compile("a", true)
            .unwrap()
            .matches_entire("ab", &cancel)
            .unwrap());
        assert!(IcuRegex::compile("[", true).is_err());
    }
    #[test]
    fn cancelled_expression_never_returns_partial_results() {
        let cancel = AtomicBool::new(true);
        assert_eq!(
            IcuRegex::compile("a", true)
                .unwrap()
                .find_all("aa", &cancel)
                .unwrap_err()
                .code,
            "workspaceSearchCancelled"
        );
    }
}
