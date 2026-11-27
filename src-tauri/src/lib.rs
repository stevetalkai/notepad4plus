mod ai;
mod clipboard;
#[cfg(test)]
mod command_manifest_tests;
#[cfg(all(target_os = "macos", debug_assertions))]
mod development_dock_icon;
mod export;
mod external_open;
mod files;
mod html_preview;
mod markdown_images;
mod markdown_preview;
mod menu;
mod migration;
mod renderer_recovery;
pub mod scripts;
mod window_state;
mod workspace;
pub mod xml_validation;
use tauri::Manager;

/// Types and helpers for apps that wrap this library and add native commands.
pub mod api {
    pub use crate::export::api as export;
    pub use crate::files::{decode_file_bytes, FileError};
    pub use crate::markdown_images::api as markdown_images;
    /// File menu items added by the wrapping app.
    pub mod menu {
        pub use crate::menu::add_export_items;
    }
    /// External XML rule files and folders for a validation session.
    pub mod xml_rules {
        pub use crate::xml_validation::engine::EngineMode;
        pub use crate::xml_validation::rule_choice::{ChosenRule, RuleChoice, SelectionResponse};
    }
    pub use crate::scripts::library::storage::DataFile;
    pub use crate::workspace::trash_file;
    /// Document sessions and disk state, for features that write workspace files.
    pub mod files {
        #[cfg(feature = "test-support")]
        pub use crate::files::{commands, snapshots};
        pub use crate::files::{
            decode_file_bytes, disk_state, opened, DocumentFile, FileError, FileSessions,
            MAX_FILE_BYTES,
        };
    }
    /// The workspace session and the internals workspace features build on:
    /// paths, the file index, search scopes, safe writes and the backup store
    /// shared by folder replace and its history. Features keep their own state
    /// in the session through `WorkspaceExtension` and `Session::state`.
    pub mod workspace {
        pub use crate::workspace::commands::check_window;
        pub use crate::workspace::replace_history_commands::backup_store;
        #[cfg(feature = "test-support")]
        pub use crate::workspace::replace_restore_test_support;
        pub use crate::workspace::{
            batch_read, batch_record, commands, creation_paths, index_controller, index_models,
            index_scan, paths, rename_platform, replace_backup_manifest, replace_backup_models,
            replace_backup_store, replace_history_active, replace_history_cleanup_state,
            replace_native_path, replace_write, replace_write_platform, search_filter, search_read,
            search_scope, session, Session, Workspace, WorkspaceExtension, WorkspaceInfo,
            WorkspaceSessions,
        };
    }
}

/// Wrapping apps supply their own Tauri context and add plugins through `extend`.
pub fn run(
    context: tauri::Context<tauri::Wry>,
    extend: impl FnOnce(tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry>,
) {
    // Script and XML workers are this same executable started with a worker argument.
    if let Some(code) = xml_validation::worker_entry() {
        std::process::exit(code);
    }
    if let Some(code) = scripts::worker_entry() {
        std::process::exit(code);
    }
    let builder = renderer_recovery::configure(tauri::Builder::default())
        .manage(external_open::initial_queue())
        // Register first: later launches transfer their args/cwd to this queue.
        .plugin(tauri_plugin_single_instance::init(
            external_open::receive_arguments,
        ))
        .plugin(tauri_plugin_dialog::init())
        .manage(clipboard::NativeClipboard::default())
        .manage(scripts::ScriptExecutions::default())
        .manage(scripts::window::ScriptWindowState::default())
        .manage(menu::NativeMenuState::default())
        .manage(files::FileSessions::default())
        .manage(files::disk_state::DiskState::default())
        .manage(markdown_preview::MarkdownPreviewState::default())
        .manage(markdown_images::MarkdownImageState::default())
        .manage(html_preview::HtmlPreviewState::default())
        .register_asynchronous_uri_scheme_protocol(
            "markdown-image",
            |context, request, responder| {
                let app = context.app_handle().clone();
                let label = context.webview_label().to_owned();
                tauri::async_runtime::spawn_blocking(move || {
                    responder.respond(markdown_preview::protocol_response(&app, &label, request));
                });
            },
        )
        .register_asynchronous_uri_scheme_protocol(
            "document-image",
            |context, request, responder| {
                let app = context.app_handle().clone();
                let label = context.webview_label().to_owned();
                tauri::async_runtime::spawn_blocking(move || {
                    responder.respond(files::document_image::protocol_response(
                        &app, &label, request,
                    ));
                });
            },
        )
        .register_asynchronous_uri_scheme_protocol("html-preview", |context, request, responder| {
            let app = context.app_handle().clone();
            let label = context.webview_label().to_owned();
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(html_preview::protocol_response(&app, &label, request));
            });
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                markdown_images::receive_drop(window, paths.clone());
            }
            if window.label() == "main" {
                if let Some(state) = window.try_state::<window_state::WindowState>() {
                    match event {
                        tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => {
                            state.observe(window)
                        }
                        tauri::WindowEvent::Destroyed => state.save(),
                        _ => {}
                    }
                }
            }
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                if let Some(state) = window.try_state::<markdown_preview::MarkdownPreviewState>() {
                    state.shutdown();
                }
                if let Some(state) = window.try_state::<html_preview::HtmlPreviewState>() {
                    state.shutdown();
                }
                if let Some(state) = window.try_state::<ai::AiState>() {
                    state.shutdown();
                }
                if let Some(state) = window.try_state::<xml_validation::XmlValidationState>() {
                    state.shutdown();
                }
                if let Some(state) = window.try_state::<scripts::window::ScriptWindowState>() {
                    state.shutdown();
                }
                if let Some(script) = window.app_handle().get_webview_window("script") {
                    let _ = script.destroy();
                }
                if let Some(state) = window.try_state::<scripts::ScriptExecutions>() {
                    state.stop_all();
                }
                if let Some(state) = window.try_state::<scripts::sharing::ScriptShares>() {
                    state.cancel();
                }
                if let Some(state) = window.try_state::<workspace::WorkspaceSessions>() {
                    state.stop_index();
                    state.stop_search();
                    state.stop_replace_preview();
                }
            }
        })
        .setup(|app| {
            renderer_recovery::install(app)?;
            app.manage(workspace::search_commands::SearchFolder::default());
            app.manage(files::drafts::Drafts::new(
                app.path().app_data_dir()?.join("document-drafts"),
            ));
            app.manage(files::stream_save::Writes::default());
            app.manage(xml_validation::XmlValidationState::new(app.handle()));
            app.manage(migration::ImportBackups::new(
                app.path().app_data_dir()?.join("ImportBackups"),
            ));
            app.manage(ai::AiState::new(ai::settings::AiSettingsStore::load(
                Some(app.path().app_config_dir()?.join("ai-settings.json")),
                Box::new(ai::settings::SystemSecretStore::new(
                    &app.config().identifier,
                )),
            )));
            app.state::<markdown_images::MarkdownImageState>()
                .configure_sources(
                    app.path()
                        .app_data_dir()?
                        .join("markdown-hosted-image-sources.json"),
                );
            let shares = scripts::sharing::ScriptShares::new(
                app.path().app_cache_dir()?.join("ScriptShares"),
            );
            app.manage(shares.clone());
            tauri::async_runtime::spawn_blocking(move || shares.clean_old());
            app.manage(scripts::library::ScriptLibrary::new(
                app.path().app_data_dir()?.join("script-plugins.json"),
                app.path().app_config_dir()?.join("selected-script.json"),
            ));
            app.manage(workspace::WorkspaceSessions::load_with_annotations(
                app.path().app_config_dir()?.join("workspace-records.json"),
                &app.path().app_data_dir()?,
            ));
            app.manage(files::snapshots::FileSnapshots(std::sync::Mutex::new(
                files::snapshots::SnapshotStore::load(
                    app.path().app_data_dir()?.join("Snapshots"),
                    app.path()
                        .app_config_dir()?
                        .join("snapshot-preferences.json"),
                ),
            )));
            app.manage(files::session_store::OpenTabsSession(
                std::sync::Mutex::new(files::session_store::SessionStore::load(
                    app.path().app_config_dir()?.join("open-tabs-session.json"),
                )),
            ));
            app.manage(files::recent::RecentFiles(std::sync::Mutex::new(
                files::recent::RecentStore::load(
                    app.path().app_config_dir()?.join("recent-documents.json"),
                ),
            )));
            app.manage(window_state::WindowState::new(
                app.path().app_config_dir()?.join("window-state.json"),
            ));
            // The main window starts hidden so the restored frame appears in place.
            window_state::restore_main(app);
            menu::install(app)?;
            if app
                .state::<external_open::ExternalOpenFiles>()
                .list()
                .is_ok_and(|items| !items.is_empty())
            {
                external_open::restore_window(app.handle());
            }
            #[cfg(debug_assertions)]
            export::self_test::start(app.handle());
            #[cfg(debug_assertions)]
            if let Some(window) = app.get_webview_window("main") {
                let scale = window.scale_factor()?;
                let inner = window.inner_size()?.to_logical::<f64>(scale);
                let outer = window.outer_size()?.to_logical::<f64>(scale);
                eprintln!(
                    "Development window: inner={}x{}, outer={}x{}, scale={}",
                    inner.width, inner.height, outer.width, outer.height, scale
                );
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            renderer_recovery::save_renderer_checkpoint,
            renderer_recovery::take_renderer_recovery,
            markdown_preview::commands::prepare_markdown_preview_assets,
            markdown_preview::commands::authorize_markdown_preview_directory,
            markdown_preview::commands::release_markdown_preview_assets,
            markdown_preview::commands::open_markdown_external_url,
            markdown_preview::commands::check_markdown_local_resources,
            markdown_preview::commands::copy_markdown_preview_image,
            markdown_preview::commands::reveal_markdown_preview_image,
            markdown_images::commands::pick_markdown_image,
            markdown_images::commands::open_markdown_image_edit,
            markdown_images::commands::read_markdown_clipboard_image,
            markdown_images::commands::insert_markdown_image_original,
            markdown_images::commands::save_markdown_image_edit,
            markdown_images::commands::cancel_markdown_image_edit,
            markdown_images::commands::insert_dropped_markdown_images,
            markdown_images::commands::open_dropped_files,
            markdown_images::commands::find_markdown_hosted_source,
            html_preview::commands::open_html_preview,
            html_preview::commands::update_html_preview,
            html_preview::commands::close_html_preview,
            export::commands::export_html,
            export::pdf::export_pdf,
            export::long_image::export_long_image,
            ai::commands::get_ai_settings,
            ai::commands::save_ai_settings,
            ai::commands::save_ai_api_key,
            ai::commands::ai_complete,
            ai::commands::cancel_ai_request,
            ai::commands::test_ai_connection,
            migration::commands::pick_mac_import_source,
            migration::commands::write_mac_import_backup,
            migration::commands::read_mac_import_backup,
            migration::commands::finish_mac_import_undo,
            xml_validation::commands::get_xml_context,
            xml_validation::commands::clear_xml_rule,
            xml_validation::commands::start_xml_validation,
            xml_validation::commands::read_xml_validation,
            xml_validation::commands::cancel_xml_validation,
            xml_validation::commands::finish_xml_validation,
            xml_validation::commands::release_xml_context,
            external_open::list_external_open_files,
            external_open::read_external_script_package,
            external_open::open_external_document,
            external_open::open_external_workspace,
            external_open::finish_external_file,
            scripts::library::load_script_library,
            scripts::library::save_script_library,
            scripts::library::change_script_pinning,
            menu::set_script_menu,
            scripts::packages::pick_script_package,
            scripts::packages::export_script_package,
            scripts::sharing::list_script_share_targets,
            scripts::sharing::share_script_package,
            scripts::window::open_script_window,
            scripts::window::close_script_window,
            scripts::window::read_script_window_state,
            scripts::window::publish_script_window_state,
            scripts::window::send_script_window_action,
            scripts::window::finish_script_window_action,
            scripts::commands::get_script_default_locale,
            scripts::commands::start_script,
            scripts::commands::read_script_result,
            scripts::commands::cancel_script,
            menu::set_menu_labels,
            workspace::commands::pick_workspace,
            workspace::commands::list_workspace_directory,
            workspace::commands::close_workspace,
            workspace::commands::release_workspace,
            workspace::commands::open_workspace_file,
            workspace::search_commands::pick_search_folder,
            workspace::search_commands::start_workspace_search,
            workspace::search_commands::read_workspace_search_page,
            workspace::search_commands::cancel_workspace_search,
            workspace::search_commands::open_workspace_search_result,
            workspace::replace_commands::start_workspace_replace_preview,
            workspace::batch_history_commands::read_workspace_batch_history_results,
            workspace::replace_commands::read_workspace_replace_preview,
            workspace::replace_commands::cancel_workspace_replace_preview,
            workspace::replace_commands::validate_workspace_replace_preview,
            workspace::replace_execution_commands::execute_workspace_replace,
            workspace::replace_history_commands::list_workspace_replace_history,
            workspace::replace_history_commands::read_workspace_replace_history_file,
            workspace::replace_history_commands::clear_workspace_replace_history,
            workspace::creation_commands::create_workspace_file,
            workspace::creation_commands::duplicate_workspace_file,
            workspace::rename_commands::rename_workspace_node,
            workspace::trash_commands::prepare_workspace_trash,
            workspace::trash_commands::trash_workspace_node,
            workspace::trash_commands::cancel_workspace_trash,
            workspace::node_utilities_commands::read_workspace_node_text,
            workspace::node_utilities_commands::show_workspace_node,
            workspace::comparison_preview::preview_workspace_comparison,
            workspace::index_commands::read_workspace_index,
            workspace::index_commands::find_workspace_files,
            workspace::index_commands::open_workspace_index_file,
            workspace::index_commands::reveal_workspace_document,
            workspace::record_commands::list_workspace_records,
            workspace::record_commands::open_saved_workspace,
            workspace::record_commands::restore_workspace,
            workspace::record_commands::cancel_workspace_restore,
            workspace::record_commands::toggle_workspace_favorite,
            workspace::record_commands::clear_recent_workspaces,
            workspace::annotation_commands::read_workspace_annotations,
            workspace::annotation_commands::write_document_annotations,
            workspace::annotation_commands::move_document_annotations,
            workspace::annotation_commands::open_workspace_annotation,
            workspace::annotation_commands::clear_workspace_bookmarks,
            workspace::annotation_commands::retry_workspace_annotations,
            clipboard::commands::read_clipboard_text,
            clipboard::commands::write_clipboard_text,
            files::commands::open_documents,
            files::stream::read_document_range,
            files::drafts::begin_draft,
            files::drafts::append_draft,
            files::drafts::finish_draft,
            files::drafts::read_draft_range,
            files::stream_save::begin_stream_save,
            files::stream_save::append_stream_save,
            files::stream_save::finish_stream_save,
            files::commands::save_document,
            files::auto_save_commands::auto_save_document,
            files::commands::release_document,
            files::encoding_commands::redecode_document,
            files::saved_commands::read_saved_document,
            files::file_info_commands::get_file_info,
            files::reveal_commands::reveal_document,
            files::history_commands::list_recent_documents,
            files::history_commands::open_recent_document,
            files::history_commands::clear_recent_documents,
            files::history_commands::reopen_document,
            files::session_commands::restore_open_tabs,
            files::session_commands::save_open_tabs,
            files::disk_commands::inspect_disk_documents,
            files::disk_commands::read_disk_document,
            files::disk_commands::accept_disk_document,
            files::snapshot_commands::list_file_snapshots,
            files::snapshot_commands::read_file_snapshot,
            files::snapshot_commands::delete_file_snapshot,
            files::snapshot_commands::get_snapshot_preferences,
            files::snapshot_commands::set_snapshot_retention,
        ]);
    extend(builder)
        .build(context)
        .expect("Failed to build notePad++++ development app")
        .run(|_app, _event| {
            #[cfg(all(target_os = "macos", debug_assertions))]
            if matches!(_event, tauri::RunEvent::Ready) {
                development_dock_icon::install();
            }
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                external_open::receive_urls(_app, urls);
            }
        });
}
