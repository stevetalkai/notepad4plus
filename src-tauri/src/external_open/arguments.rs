// Fixed main de52d696: EditorViewModel.handleExternalOpenFiles standardizes file
// URLs; paths stay native here. Never canonicalize before the no-link reader.
use crate::files::FileError;
use std::{
    ffi::OsStr,
    path::{Component, Path, PathBuf},
};

pub(super) fn file_argument(
    value: &OsStr,
    cwd: &Path,
    literal: bool,
) -> Result<PathBuf, FileError> {
    if value.is_empty() {
        return Err(argument());
    }
    let path = if let Some(text) = value.to_str() {
        if !literal && text.starts_with('-') {
            return Err(argument());
        }
        if text.as_bytes().contains(&0) {
            return Err(argument());
        }
        // A drive prefix is a Windows path, not a URL scheme.
        let drive = cfg!(windows)
            && text.as_bytes().get(1) == Some(&b':')
            && text.as_bytes()[0].is_ascii_alphabetic();
        if !drive && has_scheme(text) {
            let url = tauri::Url::parse(text).map_err(|_| argument())?;
            if url.scheme() != "file" || url.query().is_some() || url.fragment().is_some() {
                return Err(argument());
            }
            url.to_file_path().map_err(|_| argument())?
        } else {
            PathBuf::from(value)
        }
    } else {
        #[cfg(unix)]
        {
            use std::os::unix::ffi::OsStrExt;
            if value.as_bytes().contains(&0) || !literal && value.as_bytes().first() == Some(&b'-')
            {
                return Err(argument());
            }
        }
        PathBuf::from(value)
    };
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        if path.as_os_str().as_bytes().contains(&0) {
            return Err(argument());
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        if path.as_os_str().encode_wide().any(|unit| unit == 0) {
            return Err(argument());
        }
    }
    let absolute = if path.is_absolute() {
        path
    } else {
        // Reject drive-relative/root-relative Windows arguments; their base is
        // not reliably described by the single-instance callback's cwd.
        if path.has_root()
            || matches!(path.components().next(), Some(Component::Prefix(_)))
            || !cwd.is_absolute()
        {
            return Err(argument());
        }
        cwd.join(path)
    };
    normalize(&absolute)
}

fn has_scheme(value: &str) -> bool {
    let Some((prefix, _)) = value.split_once(':') else {
        return false;
    };
    !prefix.is_empty()
        && prefix.as_bytes()[0].is_ascii_alphabetic()
        && prefix
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'-' | b'.'))
}

fn normalize(path: &Path) -> Result<PathBuf, FileError> {
    let mut result = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Prefix(_) | Component::RootDir | Component::Normal(_) => {
                result.push(component.as_os_str())
            }
            Component::CurDir => {}
            Component::ParentDir => {
                result.pop();
            }
        }
    }
    if !result.is_absolute() || result.file_name().is_none() {
        return Err(argument());
    }
    Ok(result)
}

pub(super) fn argument() -> FileError {
    FileError::new("externalOpenArgument", "local file argument required")
}
