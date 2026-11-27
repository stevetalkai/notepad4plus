// Bind the stable ICU C API. Windows 10 1903+ exposes icu.lib; macOS is a
// development host only. Linux's distribution ICU renames symbols by major.
pub fn generate() {
    let target = std::env::var("CARGO_CFG_TARGET_OS").expect("target OS");
    let suffix = match target.as_str() {
        "linux" => {
            let package = pkg_config::Config::new()
                .atleast_version("60")
                .probe("icu-i18n")
                .expect(
                    "Linux directory search requires the distribution libicu development package",
                );
            let major = package.version.split('.').next().expect("ICU version");
            assert!(
                major.chars().all(|c| c.is_ascii_digit()),
                "numeric ICU major"
            );
            format!("_{major}")
        }
        "windows" => {
            println!("cargo:rustc-link-lib=icu");
            String::new()
        }
        "macos" => {
            println!("cargo:rustc-link-lib=icucore");
            String::new()
        }
        _ => panic!("unsupported directory search platform"),
    };
    let functions = [
        ("open", "uregex_open", "pattern: *const u16, length: i32, flags: u32, parse: *mut ParseError, status: *mut i32", "*mut std::ffi::c_void"),
        ("close", "uregex_close", "regex: *mut std::ffi::c_void", "()"),
        ("set_text", "uregex_setText", "regex: *mut std::ffi::c_void, text: *const u16, length: i32, status: *mut i32", "()"),
        ("find_next", "uregex_findNext", "regex: *mut std::ffi::c_void, status: *mut i32", "i8"),
        ("group_count", "uregex_groupCount", "regex: *mut std::ffi::c_void, status: *mut i32", "i32"),
        ("start", "uregex_start", "regex: *mut std::ffi::c_void, group: i32, status: *mut i32", "i32"),
        ("end", "uregex_end", "regex: *mut std::ffi::c_void, group: i32, status: *mut i32", "i32"),
        ("set_callback", "uregex_setMatchCallback", "regex: *mut std::ffi::c_void, callback: Option<unsafe extern \"C\" fn(*const std::ffi::c_void, i32) -> i8>, context: *const std::ffi::c_void, status: *mut i32", "()"),
        ("set_find_callback", "uregex_setFindProgressCallback", "regex: *mut std::ffi::c_void, callback: Option<unsafe extern \"C\" fn(*const std::ffi::c_void, i64) -> i8>, context: *const std::ffi::c_void, status: *mut i32", "()"),
        ("error_name", "u_errorName", "status: i32", "*const std::ffi::c_char"),
    ];
    let mut code = String::from("extern \"C\" {\n");
    for (rust, symbol, args, result) in functions {
        code.push_str(&format!(
            "#[link_name = \"{symbol}{suffix}\"] pub fn {rust}({args}) -> {result};\n"
        ));
    }
    code.push_str("}\n");
    let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").expect("build directory"));
    std::fs::write(out.join("search_icu_api.rs"), code).expect("ICU declarations");
    println!("cargo:rerun-if-changed=icu_build.rs");
}
