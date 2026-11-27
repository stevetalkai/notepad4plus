//! Private worker grants preserve native paths, not display strings. A grant
//! from another operating system is rejected instead of interpreting its units.
use serde::{
    de::{self, SeqAccess, Visitor},
    Deserialize, Deserializer, Serialize, Serializer,
};
use std::{
    fmt,
    path::{Path, PathBuf},
};

const MAX_PATH_UNITS: usize = 32 * 1024;
#[cfg(unix)]
type PathUnit = u8;
#[cfg(windows)]
type PathUnit = u16;

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
enum Format {
    #[serde(rename = "unixBytes")]
    Unix,
    #[serde(rename = "windowsUtf16")]
    Windows,
}
#[cfg(unix)]
const CURRENT_FORMAT: Format = Format::Unix;
#[cfg(windows)]
const CURRENT_FORMAT: Format = Format::Windows;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct EncodedPath {
    format: Format,
    #[serde(deserialize_with = "bounded_units")]
    units: Vec<PathUnit>,
}

pub(super) fn serialize<S: Serializer>(path: &Path, serializer: S) -> Result<S::Ok, S::Error> {
    #[cfg(unix)]
    let units = {
        use std::os::unix::ffi::OsStrExt;
        path.as_os_str().as_bytes().to_vec()
    };
    #[cfg(windows)]
    let units = {
        use std::os::windows::ffi::OsStrExt;
        path.as_os_str().encode_wide().collect::<Vec<_>>()
    };
    if units.is_empty() || units.len() > MAX_PATH_UNITS || units.contains(&0) {
        return Err(serde::ser::Error::custom("invalid native XML grant path"));
    }
    EncodedPath {
        format: CURRENT_FORMAT,
        units,
    }
    .serialize(serializer)
}

pub(super) fn deserialize<'de, D: Deserializer<'de>>(deserializer: D) -> Result<PathBuf, D::Error> {
    let path = EncodedPath::deserialize(deserializer)?;
    if path.format != CURRENT_FORMAT {
        return Err(de::Error::custom(
            "XML grant path belongs to another platform",
        ));
    }
    #[cfg(unix)]
    let native = {
        use std::os::unix::ffi::OsStringExt;
        std::ffi::OsString::from_vec(path.units)
    };
    #[cfg(windows)]
    let native = {
        use std::os::windows::ffi::OsStringExt;
        std::ffi::OsString::from_wide(&path.units)
    };
    Ok(PathBuf::from(native))
}

fn bounded_units<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Vec<PathUnit>, D::Error> {
    struct Units;
    impl<'de> Visitor<'de> for Units {
        type Value = Vec<PathUnit>;
        fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
            formatter.write_str("a bounded native path unit array")
        }
        fn visit_seq<A: SeqAccess<'de>>(self, mut sequence: A) -> Result<Self::Value, A::Error> {
            if sequence
                .size_hint()
                .is_some_and(|size| size > MAX_PATH_UNITS)
            {
                return Err(de::Error::custom("XML grant path is too long"));
            }
            let mut units = Vec::new();
            while let Some(unit) = sequence.next_element::<PathUnit>()? {
                if units.len() == MAX_PATH_UNITS || unit == 0 {
                    return Err(de::Error::custom("invalid native XML grant path"));
                }
                units.push(unit);
            }
            if units.is_empty() {
                return Err(de::Error::custom("empty XML grant path"));
            }
            Ok(units)
        }
    }
    deserializer.deserialize_seq(Units)
}
