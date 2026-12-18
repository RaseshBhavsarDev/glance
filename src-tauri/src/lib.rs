mod commands;
mod menu;
mod terminal;
mod v1;

use std::sync::atomic::{AtomicU32, Ordering};
use tauri::{AppHandle, Emitter, Manager, RunEvent, WebviewWindowBuilder, WindowEvent};

static NEXT_WINDOW: AtomicU32 = AtomicU32::new(1);

fn focused_label(app: &AppHandle) -> Option<String> {
    app.webview_windows()
        .into_iter()
        .find(|(_, w)| w.is_focused().unwrap_or(false))
        .map(|(l, _)| l)
}

/// Returns the new window's label (1.0: Finder / CLI opens hand a folder to it).
pub(crate) fn new_window(app: &AppHandle) -> Option<String> {
    let n = NEXT_WINDOW.fetch_add(1, Ordering::Relaxed);
    // Clone "main"'s config (overlay title bar, traffic lights, vibrancy, transparency, sizes)
    // so every window looks identical; only the label and position differ.
    let Some(mut cfg) = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "main")
        .cloned()
    else {
        eprintln!("new window: no \"main\" window config");
        return None;
    };
    cfg.label = format!("w{n}");
    cfg.create = true;
    // Cascade from the focused window, like macOS apps do.
    if let Some(w) = focused_label(app).and_then(|l| app.get_webview_window(&l)) {
        if let (Ok(pos), Ok(scale)) = (w.outer_position(), w.scale_factor()) {
            let p = pos.to_logical::<f64>(scale);
            cfg.center = false;
            cfg.x = Some(p.x + 28.0);
            cfg.y = Some(p.y + 28.0);
        }
    }
    match WebviewWindowBuilder::from_config(app, &cfg).and_then(|b| b.build()) {
        Ok(_) => Some(cfg.label),
        Err(e) => {
            eprintln!("new window: {e}");
            None
        }
    }
}

/// Lets the welcome screen's "New Window" action reuse the menu's window factory.
#[tauri::command]
async fn new_window_cmd(app: AppHandle) {
    let _ = new_window(&app);
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // Updates are only checked/installed when the UI asks (see src/updates.tsx).
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(commands::AppState::default())
        .manage(terminal::Terminals::default())
        .manage(v1::PendingOpen::default())
        .menu(menu::build)
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            match id {
                "new-window" => {
                    let _ = new_window(app);
                }
                "settings" => v1::open_settings(app),
                // Goes to the focused window, or to any window when none is focused
                // (e.g. chosen right after the app comes to the front).
                "about" | "check-updates" => {
                    let label = focused_label(app).or_else(|| app.webview_windows().into_keys().next());
                    if let Some(label) = label {
                        let _ = app.emit_to(label.as_str(), "menu", id.to_string());
                    }
                }
                // Custom Quit (⌘Q): the predefined item sends NSApp `terminate:`, which
                // bypasses RunEvent::ExitRequested. app.exit() goes through it.
                "quit" => app.exit(0),
                "close-window" => {
                    if let Some(w) = focused_label(app).and_then(|l| app.get_webview_window(&l)) {
                        let _ = w.close();
                    }
                }
                _ if menu::IDS.contains(&id) => {
                    // Menu shortcuts act on the focused window only.
                    if let Some(label) = focused_label(app) {
                        let _ = app.emit_to(label.as_str(), "menu", id.to_string());
                    }
                }
                _ => {}
            }
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                let label = window.label();
                let busy = window.state::<terminal::Terminals>().has_busy(label);
                if window.state::<commands::AppState>().must_hold_close(label, busy) {
                    api.prevent_close();
                    let _ = window.app_handle().emit_to(label, "close-requested", ());
                }
            }
            WindowEvent::Destroyed => {
                window.state::<commands::AppState>().forget(window.label());
                window.state::<terminal::Terminals>().kill_window(window.label());
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            commands::pick_folder,
            commands::open_repo,
            commands::watch_status,
            commands::restart_watcher,
            commands::recent_repos,
            commands::list_files,
            commands::list_ignored,
            commands::list_dir,
            commands::init_repo,
            commands::read_file,
            commands::big_open,
            commands::big_lines,
            commands::big_search,
            commands::big_search_cancel,
            commands::big_refresh,
            commands::big_close,
            commands::status,
            commands::diff_sides,
            commands::line_stats,
            commands::blame_file,
            commands::stash_list,
            commands::stash_push,
            commands::stash_apply,
            commands::stash_drop,
            commands::op_abort,
            commands::op_continue,
            commands::stash_show,
            commands::stash_diff_sides,
            commands::stage,
            commands::unstage,
            commands::discard,
            commands::commit,
            commands::branches,
            commands::switch_branch,
            commands::pull,
            commands::push,
            commands::search,
            commands::find_definitions,
            commands::open_in_editor,
            commands::open_in_terminal,
            commands::read_image,
            commands::open_url,
            commands::write_file,
            commands::create_file,
            commands::create_dir,
            commands::rename_path,
            commands::duplicate_path,
            commands::delete_paths,
            commands::reveal_in_finder,
            commands::set_dirty,
            commands::confirm_close,
            commands::confirm_quit,
            terminal::terminal_spawn,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_kill,
            terminal::terminal_busy,
            new_window_cmd,
            v1::git_log,
            v1::commit_files,
            v1::commit_diff_sides,
            v1::commit_message,
            v1::undo_last_commit,
            v1::set_index_content,
            v1::branch_create,
            v1::branch_rename,
            v1::branch_delete,
            v1::fetch,
            v1::git_identity,
            v1::set_repo_identity,
            v1::settings_get,
            v1::settings_update,
            v1::settings_open_file,
            v1::open_settings_cmd,
            v1::integrations_status,
            v1::install_cli,
            v1::install_finder_action,
            v1::take_open_path,
            v1::git_version,
            v1::clone_repo,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Glance")
        .run(|app, event| match event {
            RunEvent::ExitRequested { api, .. } => {
                let terms = app.state::<terminal::Terminals>();
                if let Some(label) = app.state::<commands::AppState>().quit_blocker(app, |l| terms.has_busy(l)) {
                    api.prevent_exit();
                    let _ = app.emit_to(label.as_str(), "quit-requested", ());
                }
            }
            // App exit kills every terminal session (no orphaned shells).
            RunEvent::Exit => app.state::<terminal::Terminals>().kill_everything(),
            // 1.0: folders from Finder ("Open in Glance", Open With, Dock drop) and `glance`.
            #[cfg(target_os = "macos")]
            RunEvent::Opened { urls } => {
                let paths = urls.into_iter().filter_map(|u| u.to_file_path().ok()).collect();
                v1::open_paths(app, paths);
            }
            _ => {}
        });
}
