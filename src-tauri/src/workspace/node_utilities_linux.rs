use super::{
    node_utilities_models::ShowNodeMode,
    node_utilities_platform::{interface_unavailable, show_with_fallback, Recheck, ShowAttempt},
};
use crate::files::FileError;
use gio::prelude::FileExt;
use gtk::{
    gio, glib,
    glib::{
        translate::{from_glib_full, ToGlibPtr},
        variant::ToVariant,
    },
};
use std::path::Path;

fn unavailable(error: glib::Error) -> FileError {
    FileError::new("workspaceRevealUnavailable", error.to_string())
}

fn remote_error(error: &glib::Error) -> Option<glib::GString> {
    // gio 0.18 omits the typed GDBusError wrapper. The returned name is g_malloc
    // owned; from_glib_full frees it even when classification declines fallback.
    unsafe {
        from_glib_full(gio::ffi::g_dbus_error_get_remote_error(
            error.to_glib_none().0,
        ))
    }
}

pub(super) fn show(path: &Path, recheck: Recheck<'_>) -> Result<ShowNodeMode, FileError> {
    show_with_fallback(
        path,
        recheck,
        |path| {
            // File::uri encodes native filename bytes; it does not reconstruct paths
            // from the tree's lossy display string, and it never opens the file itself.
            let uri = gio::File::for_path(path).uri();
            let parameters = (vec![uri.as_str()], "").to_variant();
            let connection = gio::bus_get_sync(gio::BusType::Session, None::<&gio::Cancellable>)
                .map_err(unavailable)?;
            recheck()?;
            // https://www.freedesktop.org/wiki/Specifications/file-manager-interface/
            // https://docs.gtk.org/gio/method.DBusConnection.call_sync.html
            match connection.call_sync(
                Some("org.freedesktop.FileManager1"),
                "/org/freedesktop/FileManager1",
                "org.freedesktop.FileManager1",
                "ShowItems",
                Some(&parameters),
                Some(glib::VariantTy::UNIT),
                gio::DBusCallFlags::NONE,
                10_000,
                None::<&gio::Cancellable>,
            ) {
                Ok(_) => Ok(ShowAttempt::SelectionRequested),
                Err(error) if interface_unavailable(remote_error(&error).as_deref()) => {
                    Ok(ShowAttempt::InterfaceUnavailable)
                }
                Err(error) => Err(unavailable(error)),
            }
        },
        |parent| {
            let uri = gio::File::for_path(parent).uri();
            recheck()?;
            gio::AppInfo::launch_default_for_uri(&uri, None::<&gio::AppLaunchContext>)
                .map_err(unavailable)
        },
    )
}
