//! CreaCore native backend.
//!
//! Layout:
//! - `commands`: thin Tauri IPC handlers.
//! - `storage`:  application-state persistence with atomic writes.
//! - `terminal`: pseudo-terminal sessions for the Terminal panel.
//! - `error`:    the error type serialized across IPC.
//! - `discord`:  Discord Rich Presence over Discord's local IPC.
//! - `external_files`: paths of dropped files and of files on the clipboard.

mod assistant;
mod commands;
mod error;
mod guard;
mod util;
pub mod storage;
pub mod terminal;
pub mod project;
pub mod git;
mod http_client;
pub mod convert;
pub mod convert_tools;
pub mod media;
pub mod p2r3;
pub mod preview;
pub mod file_types;
pub mod thumbnails;
pub mod extensions;
pub mod kernel;
pub mod node;
pub mod photo;
pub mod spotify;
pub mod video;
pub mod video_analysis;
pub mod open_dialog;
pub mod places;
pub mod net;
pub mod accounts;
pub mod discord;
pub mod external_files;

use tauri::Manager;

/// State shared with command handlers.
pub struct AppState {
    pub store: storage::StateStore,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let log_plugin = tauri_plugin_log::Builder::new()
        .level(if cfg!(debug_assertions) {
            log::LevelFilter::Debug
        } else {
            log::LevelFilter::Info
        })
        .targets([
            tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
            tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::LogDir { file_name: None }),
            tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Webview),
        ])
        .build();

    // The uninstaller runs `creacore.exe --unregister-file-types`.
    if std::env::args().any(|a| a == "--unregister-file-types") {
        let _ = file_types::unregister();
        let _ = file_types::apply_icons(&[], std::path::Path::new(""), &Default::default());
        return;
    }
    let cwd = std::env::current_dir().unwrap_or_default();
    let launch = file_types::paths_from_args(std::env::args().skip(1), &cwd);

    // Desktop systems add their own plugins below.
    #[cfg_attr(mobile, allow(unused_mut))]
    let mut builder = tauri::Builder::default();

    // Must be registered first: a second launch focuses the running instance
    // (or opens its main window again) instead of using the same state files twice.
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            // Files opened from Explorer while CreaCore runs go to the running window.
            let paths = file_types::paths_from_args(args.into_iter().skip(1), std::path::Path::new(&cwd));
            commands::app::launched_again(app, paths);
        }));
    }

    // Restores size, position, maximized and fullscreen state of every
    // window on launch and saves it on exit. Windows start hidden
    // (tauri.conf.json) and are moved while hidden; the page shows its
    // window once it has drawn the workbench, so nothing flashes at the
    // default size or in grey first. Phones have one full-screen window.
    #[cfg(desktop)]
    {
        builder = builder.plugin(
            tauri_plugin_window_state::Builder::default()
                // Decorations follow the title bar setting; visibility is the page's to decide.
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::all()
                        - tauri_plugin_window_state::StateFlags::DECORATIONS
                        - tauri_plugin_window_state::StateFlags::VISIBLE,
                )
                .build(),
        );
    }

    let result = builder
        .plugin(log_plugin)
        // Safety net: a window whose page never shows it (a script error
        // before startup) still appears.
        .on_page_load(|webview, payload| {
            if payload.event() != tauri::webview::PageLoadEvent::Finished {
                return;
            }
            let window = webview.window();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(4));
                if !window.is_visible().unwrap_or(true) {
                    log::warn!("window {} was not shown by its page; showing it", window.label());
                    let _ = window.show();
                }
            });
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .manage(media::MediaServer::default())
        .manage(preview::PreviewServer::default())
        .manage(commands::search::Searches::default())
        .manage(commands::mobile_update::PendingUpdate::default())
        .manage(commands::file_types::LaunchPaths(std::sync::Mutex::new(launch)))
        // Live previews of HTML files (see preview.rs).
        .register_asynchronous_uri_scheme_protocol("preview", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || responder.respond(app.state::<preview::PreviewServer>().respond(&request)));
        })
        // Video and audio for the video editor, streamed with byte ranges (see media.rs).
        .register_asynchronous_uri_scheme_protocol("media", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || responder.respond(app.state::<media::MediaServer>().respond(&request)));
        })
        // The p2r3/convert build the converter calls (see p2r3.rs).
        .register_asynchronous_uri_scheme_protocol("p2r3", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || responder.respond(p2r3::respond(&app, &request)));
        })
        .setup(|app| {
            let store = storage::StateStore::new(commands::app::state_dir(app.handle()));
            log::info!("application state directory: {}", store.root().display());
            // Opened with a file, CreaCore starts in the folder of that file, and so would the programs
            // it runs. Some look for others in that folder first, where a download could have put its own.
            // Only here: a second start reads its folder before this.
            if let Some(own) = std::env::current_exe().ok().as_deref().and_then(std::path::Path::parent) {
                let _ = std::env::set_current_dir(own);
            }
            app.manage(AppState { store });
            commands::app::open_main(app.handle())?;
            if let Ok(cache) = app.path().app_cache_dir() {
                project::unpack::set_cache(cache.join("archives"));
                convert::handlers::set_office_profile(cache.join("office"));
                // What can be made again goes after two months. Dropped files stay: a project may use them.
                std::thread::spawn(move || {
                    for folder in [thumbnails::cache_dir(cache.clone()), video_analysis::cache_dir(cache), commands::convert::preview_dir()] {
                        util::clear_old(&folder, std::time::Duration::from_secs(60 * 24 * 60 * 60));
                    }
                });
            }
            app.manage(terminal::TerminalManager::default());
            app.manage(project::ProjectWatcher::default());
            app.manage(discord::DiscordPresence::default());
            app.manage(external_files::DropBridge::default());
            app.manage(std::sync::Arc::new(convert::Converter::default()));
            app.manage(video::Exports::default());
            app.manage(node::NodeHosts::default());
            app.manage(convert_tools::Downloads::default());
            app.manage(spotify::Spotify::default());
            app.manage(assistant::Running::default());
            app.manage(assistant::mcp::McpServers::default());
            app.manage(commands::net::setup(app.handle())?);

            // The updater needs a signing public key and an endpoint in
            // `plugins.updater` (see docs/decisions/0008). Builds without
            // that configuration run without the plugin; the frontend asks
            // `updater_available` before offering update checks.
            #[cfg(desktop)]
            if commands::app::updater_configured(app.handle()) {
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            } else {
                log::info!("updater not configured for this build");
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // A closed window's folder watcher goes with it.
            if let tauri::WindowEvent::Destroyed = event {
                window.state::<project::ProjectWatcher>().stop(window.label());
                window.state::<external_files::DropBridge>().forget(window.label());
                window.state::<node::NodeHosts>().stop_window(window.label());
                window.state::<assistant::mcp::McpServers>().stop_window(window.label());
            }
        })
        .invoke_system(guard::ipc_script())
        .invoke_handler(guard::checked(tauri::generate_handler![
            commands::app::app_info,
            commands::mobile_update::mobile_update_available,
            commands::net::net_status,
            commands::net::net_start,
            commands::net::net_stop,
            commands::net::net_set_enabled,
            commands::net::net_set_device_name,
            commands::net::net_add_share,
            commands::net::net_remove_share,
            commands::net::net_create_invite,
            commands::net::net_cancel_invite,
            commands::net::net_inspect_invite,
            commands::net::net_pair,
            commands::net::net_answer,
            commands::net::net_set_peer_access,
            commands::net::net_forget_peer,
            commands::net::net_connect,
            commands::net::net_disconnect,
            commands::net::net_remote,
            commands::net::net_send_files,
            commands::net::net_cancel_send,
            commands::net::net_send_clipboard,
            commands::net::net_set_peer_options,
            commands::net::net_set_receive_folder,
            commands::net::live_files,
            commands::external_files::clipboard_set_text,
            commands::mobile_update::mobile_update_check,
            commands::mobile_update::mobile_update_download,
            commands::app::open_devtools,
            commands::search::search_start,
            commands::search::search_cancel,
            commands::search::folder_usage,
            commands::search::file_kinds,
            commands::search::folder_duplicates,
            commands::net_tools::http_send,
            commands::app::window_open,
            commands::files::file_read_bytes,
            commands::files::file_read_head,
            commands::files::file_read_part,
            commands::project::archive_create,
            commands::project::archive_extract,
            commands::files::file_patch,
            commands::history::history_read,
            commands::history::history_write,
            commands::history::history_delete,
            commands::history::history_prune,
            commands::files::open_in_default_app,
            commands::convert::office_preview,
            commands::app::updater_available,
            commands::storage::state_read,
            commands::storage::state_write,
            commands::storage::state_delete,
            commands::files::file_read_text,
            commands::images::image_read,
            commands::accounts::account_helper,
            commands::accounts::account_sign_in,
            commands::accounts::account_sign_in_token,
            commands::accounts::account_sign_out,
            commands::accounts::git_publish,
            commands::git::git_remotes,
            commands::images::image_write,
            commands::files::file_write_text,
            commands::files::file_write_bytes,
            commands::files::file_write_part,
            commands::files::known_paths,
            commands::terminal::terminal_spawn,
            commands::terminal::terminal_write,
            commands::terminal::terminal_resize,
            commands::terminal::terminal_kill,
            commands::terminal::terminal_default_shell,
            commands::project::fs_list_dir,
            commands::project::fs_stat,
            commands::project::fs_list_files,
            commands::project::fs_find_files,
            commands::project::fs_find_stop,
            commands::project::fs_create,
            commands::project::fs_rename,
            commands::project::fs_copy,
            commands::project::fs_delete,
            commands::project::project_watch,
            commands::project::project_unwatch,
            commands::git::git_info,
            commands::git::git_repositories,
            commands::git::git_status,
            commands::git::git_stage,
            commands::git::git_unstage,
            commands::git::git_discard,
            commands::git::git_commit,
            commands::git::git_branches,
            commands::git::git_diff,
            commands::git::git_log,
            commands::git::git_file_log,
            commands::git::git_commit_diff,
            commands::git::git_show,
            commands::git::git_blame,
            commands::git::git_clone,
            commands::git::git_download,
            commands::git::git_remote,
            commands::convert::convert_catalog,
            commands::convert::convert_targets,
            commands::convert::convert_file,
            commands::convert::convert_install,
            commands::convert::convert_tools,
            commands::convert::convert_tool_download,
            commands::convert::convert_tool_stop,
            commands::convert::convert_tool_remove,
            commands::video::media_allow,
            commands::video::video_probe,
            commands::video::video_export,
            commands::video::video_export_cancel,
            commands::video::video_preview_copy,
            commands::video::video_sound_bands,
            commands::video::video_speech_samples,
            commands::video::video_frame_colors,
            commands::preview::html_preview_set,
            commands::preview::html_preview_close,
            commands::file_types::launch_paths,
            commands::thumbnails::thumbnail,
            commands::thumbnails::picture_size,
            commands::open_dialog::pick_file_or_folder,
            commands::places::fs_places,
            commands::extensions::extensions_search,
            commands::extensions::extensions_details,
            commands::extensions::extensions_text,
            commands::extensions::extensions_install,
            commands::extensions::extensions_install_file,
            commands::extensions::extensions_list,
            commands::extensions::extensions_uninstall,
            commands::extensions::extensions_read,
            commands::kernel::kernel_find,
            commands::kernel::kernel_start,
            commands::node::node_find,
            commands::node::node_check,
            commands::node::node_install_lts,
            commands::node::node_host_start,
            commands::node::node_host_send,
            commands::node::node_host_stop,
            commands::assistant::ai_key_set,
            commands::assistant::ai_key_delete,
            commands::assistant::ai_key_origin,
            commands::assistant::ai_send,
            commands::assistant::ai_run,
            commands::assistant::ai_cancel,
            commands::assistant::ai_mcp_start,
            commands::assistant::ai_mcp_answer,
            commands::assistant::ai_mcp_stop,
            commands::assistant::ai_mcp_copy_setup,
            commands::assistant::ai_mcp_renew,
            commands::assistant::ai_agent_find,
            commands::assistant::ai_agent_check,
            commands::assistant::ai_agent_start,
            commands::spotify::spotify_info,
            commands::spotify::spotify_sign_in,
            commands::spotify::spotify_cancel_sign_in,
            commands::spotify::spotify_sign_out,
            commands::spotify::spotify_get,
            commands::spotify::spotify_move,
            commands::spotify::spotify_add,
            commands::spotify::spotify_play,
            commands::spotify::spotify_pause,
            commands::file_types::file_types_current,
            commands::file_types::file_types_register,
            commands::file_types::file_types_unregister,
            commands::file_types::file_types_open_settings,
            commands::file_types::file_icons_openers,
            commands::file_types::file_icons_apply,
            commands::discord::discord_update,
            commands::discord::discord_disconnect,
            commands::discord::discord_built_in_id,
            commands::external_files::drop_bridge_enable,
            commands::external_files::clipboard_file_paths,
            commands::external_files::clipboard_set_file_paths,
            commands::external_files::fs_import_bytes,
        ]))
        .build(tauri::generate_context!());

    match result {
        Ok(app) => app.run(|handle, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(terminals) = handle.try_state::<terminal::TerminalManager>() {
                    terminals.kill_all();
                }
                if let Some(presence) = handle.try_state::<discord::DiscordPresence>() {
                    presence.disconnect();
                }
                if let Some(hosts) = handle.try_state::<node::NodeHosts>() {
                    hosts.stop_all();
                }
                if let Some(exports) = handle.try_state::<video::Exports>() {
                    exports.cancel_all();
                }
                if let Some(running) = handle.try_state::<assistant::Running>() {
                    running.cancel_all();
                }
            }
        }),
        Err(err) => fatal(err),
    }
}

fn fatal(err: tauri::Error) {
    // Logging may not be initialised if the builder failed early.
    eprintln!("fatal: failed to run application: {err}");
    std::process::exit(1);
}
