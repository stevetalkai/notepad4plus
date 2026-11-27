// R15: restore the main window's size, position and maximized state on the
// next launch, kept on a display that is still connected. Fixed main relied on
// macOS window restoration and kept windows inside the visible screen
// (notePadApp.swift:1138-1283); Windows and Linux need both done here. All
// values are physical pixels in the desktop's virtual coordinates. Wayland
// ignores positions, so only the size and maximized state apply there.
use serde::{Deserialize, Serialize};
use std::{io::Write, path::PathBuf, sync::Mutex};
use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

const MAX_FILE_BYTES: u64 = 4096;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Geometry {
    pub version: u8,
    /// Outer frame position and size, and the inner (content) size.
    pub x: i32,
    pub y: i32,
    pub frame_width: u32,
    pub frame_height: u32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Area {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

fn overlap(start: i32, length: u32, area_start: i32, area_length: u32) -> i64 {
    let end = i64::from(start) + i64::from(length);
    let area_end = i64::from(area_start) + i64::from(area_length);
    (end.min(area_end) - i64::from(start).max(i64::from(area_start))).max(0)
}

/// Keep the frame on the display it overlaps most (else the first display),
/// shrinking it to fit and moving it fully inside that work area.
pub(crate) fn place(saved: Geometry, areas: &[Area]) -> Option<Geometry> {
    let area = areas
        .iter()
        .max_by_key(|area| {
            overlap(saved.x, saved.frame_width, area.x, area.width)
                * overlap(saved.y, saved.frame_height, area.y, area.height)
        })
        .filter(|area| {
            overlap(saved.x, saved.frame_width, area.x, area.width)
                * overlap(saved.y, saved.frame_height, area.y, area.height)
                > 0
        })
        .or_else(|| areas.first())?;
    let frame_width = saved.frame_width.min(area.width);
    let frame_height = saved.frame_height.min(area.height);
    let width = saved
        .width
        .saturating_sub(saved.frame_width - frame_width)
        .max(1);
    let height = saved
        .height
        .saturating_sub(saved.frame_height - frame_height)
        .max(1);
    let clamp = |value: i32, start: i32, room: u32, size: u32| {
        let last = i64::from(start) + i64::from(room) - i64::from(size);
        i64::from(value).clamp(i64::from(start), last) as i32
    };
    Some(Geometry {
        x: clamp(saved.x, area.x, area.width, frame_width),
        y: clamp(saved.y, area.y, area.height, frame_height),
        frame_width,
        frame_height,
        width,
        height,
        ..saved
    })
}

fn valid(geometry: &Geometry) -> bool {
    geometry.version == 1
        && (1..=32_768).contains(&geometry.width)
        && (1..=32_768).contains(&geometry.height)
        && geometry.frame_width >= geometry.width
        && geometry.frame_height >= geometry.height
        && geometry.frame_width <= 32_768
        && geometry.frame_height <= 32_768
}

pub struct WindowState {
    path: PathBuf,
    current: Mutex<Option<Geometry>>,
}

impl WindowState {
    pub fn new(path: PathBuf) -> Self {
        Self {
            path,
            current: Mutex::new(None),
        }
    }

    fn read(&self) -> Option<Geometry> {
        let metadata = std::fs::symlink_metadata(&self.path).ok()?;
        if !metadata.is_file() || metadata.len() > MAX_FILE_BYTES {
            return None;
        }
        let geometry: Geometry = serde_json::from_slice(&std::fs::read(&self.path).ok()?).ok()?;
        valid(&geometry).then_some(geometry)
    }

    /// Before the main window is shown: apply the clamped saved frame.
    pub fn restore(&self, window: &WebviewWindow) {
        let Some(saved) = self.read() else { return };
        let areas: Vec<Area> = window
            .available_monitors()
            .unwrap_or_default()
            .iter()
            .map(|monitor| {
                let area = monitor.work_area();
                Area {
                    x: area.position.x,
                    y: area.position.y,
                    width: area.size.width,
                    height: area.size.height,
                }
            })
            .filter(|area| area.width > 0 && area.height > 0)
            .collect();
        let Some(geometry) = place(saved, &areas) else {
            return;
        };
        let _ = window.set_size(PhysicalSize::new(geometry.width, geometry.height));
        let _ = window.set_position(PhysicalPosition::new(geometry.x, geometry.y));
        if geometry.maximized {
            let _ = window.maximize();
        }
        if let Ok(mut current) = self.current.lock() {
            *current = Some(geometry);
        }
    }

    /// On move/resize: remember the normal frame; a maximized or minimized
    /// window keeps the last normal frame and only records the flag.
    pub fn observe(&self, window: &tauri::Window) {
        if window.is_minimized().unwrap_or(false) {
            return;
        }
        let maximized = window.is_maximized().unwrap_or(false);
        let Ok(mut current) = self.current.lock() else {
            return;
        };
        if maximized {
            if let Some(geometry) = current.as_mut() {
                geometry.maximized = true;
            }
            return;
        }
        let (Ok(position), Ok(outer), Ok(inner)) = (
            window.outer_position(),
            window.outer_size(),
            window.inner_size(),
        ) else {
            return;
        };
        let geometry = Geometry {
            version: 1,
            x: position.x,
            y: position.y,
            frame_width: outer.width.max(inner.width),
            frame_height: outer.height.max(inner.height),
            width: inner.width,
            height: inner.height,
            maximized: false,
        };
        if valid(&geometry) {
            *current = Some(geometry);
        }
    }

    /// When the main window is destroyed: write the last frame atomically.
    pub fn save(&self) {
        let Some(geometry) = self.current.lock().ok().and_then(|current| *current) else {
            return;
        };
        let Some(parent) = self.path.parent() else {
            return;
        };
        let _ = (|| -> std::io::Result<()> {
            std::fs::create_dir_all(parent)?;
            let mut file = tempfile::NamedTempFile::new_in(parent)?;
            file.write_all(&serde_json::to_vec(&geometry).map_err(std::io::Error::other)?)?;
            file.as_file().sync_all()?;
            file.persist(&self.path).map_err(|error| error.error)?;
            Ok(())
        })();
    }
}

pub fn restore_main(app: &tauri::App) {
    if let (Some(window), Some(state)) = (
        app.get_webview_window("main"),
        app.try_state::<WindowState>(),
    ) {
        state.restore(&window);
        let _ = window.show();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(x: i32, y: i32, width: u32, height: u32) -> Geometry {
        Geometry {
            version: 1,
            x,
            y,
            frame_width: width,
            frame_height: height + 30,
            width,
            height,
            maximized: false,
        }
    }

    const PRIMARY: Area = Area {
        x: 0,
        y: 0,
        width: 1920,
        height: 1040,
    };
    const RIGHT: Area = Area {
        x: 1920,
        y: 0,
        width: 1280,
        height: 1024,
    };

    #[test]
    fn frames_stay_on_a_connected_display() {
        // Unchanged when it already fits.
        let saved = frame(100, 80, 1280, 800);
        assert_eq!(place(saved, &[PRIMARY, RIGHT]), Some(saved));
        // Mostly on the second display: kept there and pulled fully inside.
        let edge = place(frame(3000, 500, 1000, 700), &[PRIMARY, RIGHT]).unwrap();
        assert_eq!((edge.x, edge.y), (2200, 294));
        // Its display was disconnected: moved onto the first one.
        let lost = place(frame(5000, 200, 1280, 800), &[PRIMARY]).unwrap();
        assert_eq!((lost.x, lost.y), (640, 200));
        // Larger than the work area: shrunk, inner size reduced by the same amount.
        let big = place(frame(-50, -40, 2400, 1200), &[PRIMARY]).unwrap();
        assert_eq!(
            (
                big.x,
                big.y,
                big.frame_width,
                big.frame_height,
                big.width,
                big.height
            ),
            (0, 0, 1920, 1040, 1920, 1010)
        );
        assert_eq!(place(saved, &[]), None);
    }

    #[test]
    fn saved_state_round_trips_and_rejects_bad_files() {
        let directory = tempfile::tempdir().unwrap();
        let state = WindowState::new(directory.path().join("window-state.json"));
        assert_eq!(state.read(), None);
        let geometry = Geometry {
            maximized: true,
            ..frame(10, 20, 1300, 820)
        };
        *state.current.lock().unwrap() = Some(geometry);
        state.save();
        assert_eq!(state.read(), Some(geometry));
        for bad in [
            r#"{"version":2,"x":0,"y":0,"frameWidth":10,"frameHeight":10,"width":10,"height":10,"maximized":false}"#,
            r#"{"version":1,"x":0,"y":0,"frameWidth":5,"frameHeight":10,"width":10,"height":10,"maximized":false}"#,
            "not json",
        ] {
            std::fs::write(directory.path().join("window-state.json"), bad).unwrap();
            assert_eq!(state.read(), None, "{bad}");
        }
    }
}
