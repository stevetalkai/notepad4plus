use super::{
    failure,
    paths::{selected_path, DirectorySnapshot},
    ResourceFailure,
};
use reqwest::Url;
use std::path::PathBuf;

pub(super) fn resource_path(
    input: &str,
    base: Option<&DirectorySnapshot>,
) -> Result<(PathBuf, String), ResourceFailure> {
    if input.is_empty() {
        return Err(failure(input, "invalid_path"));
    }
    let url = match Url::parse(input) {
        Ok(url) => url,
        Err(_) => {
            // reqwest reexports Url, not url::ParseError. A colon denotes an
            // attempted absolute scheme; malformed absolute URLs stay rejected.
            if input.contains(':') {
                return Err(failure(input, "invalid_path"));
            }
            let base = base.ok_or_else(|| failure(input, "unauthorized"))?;
            let base_url =
                Url::from_directory_path(&base.path).map_err(|_| failure(input, "invalid_path"))?;
            base_url
                .join(input)
                .map_err(|_| failure(input, "invalid_path"))?
        }
    };
    if url.scheme() != "file"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url
            .host_str()
            .is_some_and(|host| !host.is_empty() && !host.eq_ignore_ascii_case("localhost"))
    {
        return Err(failure(input, "unsupported_url"));
    }
    if url.query().is_some() || url.fragment().is_some() {
        return Err(failure(input, "invalid_path"));
    }
    let path = url
        .to_file_path()
        .map_err(|_| failure(input, "invalid_path"))?;
    Ok((selected_path(&path)?, url.into()))
}
