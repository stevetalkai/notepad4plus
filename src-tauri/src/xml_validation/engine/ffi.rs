//! Only this private ABI crosses C. libxml struct layouts stay in matching C headers.
use std::ffi::{c_char, c_int, c_void};

#[repr(C)]
pub(super) struct Input {
    pub text: *const u8,
    pub text_length: usize,
    pub document_uri: *const c_char,
    pub rule_uri: *const c_char,
    pub mode: c_int,
}

#[repr(C)]
pub(super) struct Issue {
    pub line: c_int,
    pub column: c_int,
    pub message: *const c_char,
    pub file: *const c_char,
    pub is_document: c_int,
}

#[repr(C)]
pub(super) struct Callbacks {
    pub open: unsafe extern "C" fn(
        *mut c_void,
        *const c_char,
        *const c_char,
        c_int,
        c_int,
        c_int,
        *mut *const c_char,
    ) -> *mut c_void,
    pub read: unsafe extern "C" fn(*mut c_void, *mut c_void, *mut u8, c_int) -> c_int,
    pub close: unsafe extern "C" fn(*mut c_void, *mut c_void) -> c_int,
    pub issue: unsafe extern "C" fn(*mut c_void, *const Issue),
}

unsafe extern "C" {
    /// 0 valid, 1 invalid, 2 memory cap, 3 diagnostic cap, 4 unavailable.
    pub(super) fn np_xml_validate(
        input: *const Input,
        callbacks: *const Callbacks,
        user: *mut c_void,
    ) -> c_int;
}
