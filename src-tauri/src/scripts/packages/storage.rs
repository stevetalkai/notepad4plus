use super::{
    format,
    models::{ScriptPackageCandidate, ScriptPackageExported},
};
use crate::{files::FileError, scripts::library::PackageFile};
use std::path::Path;

pub(super) fn read_chosen(
    path: Option<&Path>,
) -> Result<Option<ScriptPackageCandidate>, FileError> {
    let Some(path) = path else {
        return Ok(None);
    };
    let (_, bytes) = PackageFile::open(path).map_err(package_error)?;
    let bytes = bytes
        .ok_or_else(|| FileError::new("scriptPackageRead", "chosen package no longer exists"))?;
    format::decode(&bytes, file_name(path)).map(Some)
}

pub(super) fn write_chosen(
    path: Option<&Path>,
    bytes: &[u8],
) -> Result<Option<ScriptPackageExported>, FileError> {
    let Some(path) = path else {
        return Ok(None);
    };
    let (mut target, _) = PackageFile::open(path).map_err(package_error)?;
    target.write(bytes).map_err(package_error)?;
    Ok(Some(ScriptPackageExported {
        file_name: file_name(path),
    }))
}

pub(super) fn package_error(error: FileError) -> FileError {
    let code = match error.code {
        "scriptLibraryRead" => "scriptPackageRead",
        "scriptLibraryWrite" => "scriptPackageWrite",
        "scriptLibraryChanged" => "scriptPackageChanged",
        "scriptLibraryTooLarge" => "scriptPackageTooLarge",
        "scriptLibraryInvalid" => "scriptPackageInvalid",
        "scriptLibraryUnavailable" => "scriptPackageUnavailable",
        code if code.starts_with("scriptPackage") => error.code,
        _ => "scriptPackageUnavailable",
    };
    FileError::new(code, error.detail)
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}
