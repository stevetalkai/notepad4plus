//! Fixed source and matching headers: never bind against the host's libxml2.
use sha2::{Digest, Sha256};
use std::{env, fs, path::PathBuf, process::Command};

const VERSION: &str = "2.15.4";
const SHA256: &str = "b8f437b21383b93bf5cb43321c5c864897669f5913a990f4e4ed382a260f512d";

pub fn generate() {
    let root = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").expect("manifest directory"));
    let archive = root.join(format!("vendor/libxml2-{VERSION}-source.tar.xz"));
    let bytes = fs::read(&archive).expect("fixed XML source archive");
    assert_eq!(
        format!("{:x}", Sha256::digest(&bytes)),
        SHA256,
        "XML source checksum"
    );
    let output =
        PathBuf::from(env::var_os("OUT_DIR").expect("build directory")).join(&SHA256[..12]);
    let source_root = output.join("xml-source");
    let source = source_root.join(format!("libxml2-{VERSION}"));
    if !source.join(".notepad-source-complete").exists() {
        fs::create_dir_all(&source_root).expect("XML source output directory");
        let status = Command::new(env::var_os("CMAKE").unwrap_or_else(|| "cmake".into()))
            .args(["-E", "tar", "xJf"])
            .arg(&archive)
            .current_dir(&source_root)
            .status()
            .expect("CMake is required to unpack the fixed XML source");
        assert!(status.success(), "fixed XML source unpack failed");
        assert!(source.join("include/libxml/parser.h").is_file());
        fs::write(source.join(".notepad-source-complete"), SHA256).expect("XML source stamp");
    }
    let target = env::var("CARGO_CFG_TARGET_OS").expect("target OS");
    let mut config = cmake::Config::new(&source);
    config
        .out_dir(output.join("xml-static"))
        .profile("Release")
        .define("BUILD_SHARED_LIBS", "OFF")
        .define("CMAKE_POSITION_INDEPENDENT_CODE", "ON")
        .define("CMAKE_C_VISIBILITY_PRESET", "hidden")
        .define("CMAKE_INSTALL_LIBDIR", "lib")
        .define("LIBXML2_WITH_CATALOG", "OFF")
        .define("LIBXML2_WITH_HTTP", "OFF")
        .define("LIBXML2_WITH_MODULES", "OFF")
        // Each validation owns one single-threaded child. The Rust engine mutex
        // also serializes direct checks, so no TLS destructors can race its quota.
        .define("LIBXML2_WITH_THREADS", "OFF")
        .define("LIBXML2_WITH_PROGRAMS", "OFF")
        .define("LIBXML2_WITH_TESTS", "OFF")
        .define("LIBXML2_WITH_PYTHON", "OFF")
        .define("LIBXML2_WITH_DOCS", "OFF")
        .define(
            "LIBXML2_WITH_ICU",
            if target == "windows" { "ON" } else { "OFF" },
        )
        .define(
            "LIBXML2_WITH_ICONV",
            if target == "windows" { "OFF" } else { "ON" },
        )
        .define("LIBXML2_WITH_ISO8859X", "ON")
        .define("LIBXML2_WITH_VALID", "ON")
        .define("LIBXML2_WITH_SCHEMAS", "ON");
    if target == "windows" {
        config.define("CMAKE_MODULE_PATH", root.join("vendor/cmake"));
    }
    let installed = config.build();
    let bridge = root.join("src/xml_validation/engine");
    cc::Build::new()
        .files([bridge.join("bridge.c"), bridge.join("memory.c")])
        .include(&bridge)
        .include(installed.join("include/libxml2"))
        .define("LIBXML_STATIC", None)
        .flag_if_supported("-fvisibility=hidden")
        .flag_if_supported("-std=c11")
        .compile("notepad_xml_bridge");
    println!(
        "cargo:rustc-link-search=native={}",
        installed.join("lib").display()
    );
    // Upstream sets PREFIX lib even on MSVC (libxml2.lib, not xml2.lib).
    let library = if env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        "libxml2"
    } else {
        "xml2"
    };
    println!("cargo:rustc-link-lib=static={library}");
    if target == "macos" {
        println!("cargo:rustc-link-lib=iconv");
    } else if target == "windows" {
        // Fixed libxml2 uses BCryptGenRandom on Windows.
        println!("cargo:rustc-link-lib=bcrypt");
    } else if target == "linux" {
        // GNU libc supplies iconv itself. Other distributions may use libiconv.
        let cache = fs::read_to_string(output.join("xml-static/build/CMakeCache.txt"))
            .expect("XML CMake configuration");
        if let Some(library) = cache
            .lines()
            .find_map(|line| line.strip_prefix("Iconv_LIBRARY:FILEPATH="))
        {
            let path = PathBuf::from(library);
            if path.is_file() {
                println!(
                    "cargo:rustc-link-search=native={}",
                    path.parent().unwrap().display()
                );
                println!("cargo:rustc-link-lib=iconv");
            }
        }
    }
    println!("cargo:rerun-if-changed=xml_build.rs");
    println!("cargo:rerun-if-changed={}", archive.display());
    println!("cargo:rerun-if-changed={}", bridge.display());
    println!("cargo:rerun-if-changed=vendor/cmake");
    println!("cargo:rerun-if-changed=vendor/windows-icu");
}
