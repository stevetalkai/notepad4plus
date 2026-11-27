#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    notepad_tauri_rebuild_lib::run(tauri::generate_context!(), |builder| builder);
}
