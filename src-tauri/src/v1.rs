//! 1.0 commands: history, amend/undo, line staging, branches, fetch, identity, settings window,
//! `glance` CLI + Finder Quick Action, and opening folders handed over by Finder / the CLI.
use crate::commands::{blocking, AppState};
use glance_core::git::{branch, history, identity, ops, remote};
use glance_core::{settings, Change, CommitInfo, DiffSides, Identity};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow, WebviewWindowBuilder};

type R<T> = Result<T, String>;

// ---- Git ----

#[tauri::command]
pub async fn git_log(window: WebviewWindow, state: State<'_, AppState>, path: Option<String>, skip: usize, limit: usize) -> R<Vec<CommitInfo>> {
    let root = state.root(&window)?;
    blocking(move || history::log(&root, path.as_deref(), skip, limit)).await
}

#[tauri::command]
pub async fn commit_files(window: WebviewWindow, state: State<'_, AppState>, sha: String) -> R<Vec<Change>> {
    let root = state.root(&window)?;
    blocking(move || history::files(&root, &sha)).await
}

#[tauri::command]
pub async fn commit_diff_sides(window: WebviewWindow, state: State<'_, AppState>, sha: String, path: String, orig_path: Option<String>) -> R<DiffSides> {
    let root = state.root(&window)?;
    blocking(move || history::diff_sides(&root, &sha, &path, orig_path.as_deref())).await
}

/// Full message of `sha` ("HEAD" allowed: used to prefill Amend).
#[tauri::command]
pub async fn commit_message(window: WebviewWindow, state: State<'_, AppState>, sha: String) -> R<String> {
    let root = state.root(&window)?;
    blocking(move || {
        if sha == "HEAD" {
            return glance_core::git::git(&root).args(["log", "-1", "--format=%B", "HEAD"]).run_string().map(|s| s.trim_end().to_string());
        }
        history::message(&root, &sha)
    })
    .await
}

#[tauri::command]
pub async fn undo_last_commit(window: WebviewWindow, state: State<'_, AppState>) -> R<String> {
    let root = state.root(&window)?;
    blocking(move || ops::undo_last_commit(&root)).await
}

#[tauri::command]
pub async fn set_index_content(window: WebviewWindow, state: State<'_, AppState>, path: String, content: String) -> R<()> {
    let root = state.root(&window)?;
    blocking(move || ops::set_index_content(&root, &path, &content)).await
}

#[tauri::command]
pub async fn branch_create(window: WebviewWindow, state: State<'_, AppState>, name: String, start: Option<String>, checkout: bool) -> R<()> {
    let root = state.root(&window)?;
    blocking(move || branch::create(&root, &name, start.as_deref(), checkout)).await
}

#[tauri::command]
pub async fn branch_rename(window: WebviewWindow, state: State<'_, AppState>, old: String, new: String) -> R<()> {
    let root = state.root(&window)?;
    blocking(move || branch::rename(&root, &old, &new)).await
}

#[tauri::command]
pub async fn branch_delete(window: WebviewWindow, state: State<'_, AppState>, name: String, force: bool) -> R<()> {
    let root = state.root(&window)?;
    blocking(move || branch::delete(&root, &name, force)).await
}

#[tauri::command]
pub async fn fetch(window: WebviewWindow, state: State<'_, AppState>) -> R<String> {
    let root = state.root(&window)?;
    blocking(move || remote::fetch(&root)).await
}

#[tauri::command]
pub async fn git_identity(window: WebviewWindow, state: State<'_, AppState>) -> R<Identity> {
    let root = state.root(&window)?;
    blocking(move || identity::identity(&root)).await
}

/// Only ever writes this repo's .git/config.
#[tauri::command]
pub async fn set_repo_identity(window: WebviewWindow, state: State<'_, AppState>, name: String, email: String) -> R<()> {
    let root = state.root(&window)?;
    blocking(move || identity::set_repo_identity(&root, &name, &email)).await
}

// ---- Settings ----

fn settings_file(app: &AppHandle) -> R<PathBuf> {
    Ok(app.path().app_config_dir().map_err(|e| e.to_string())?.join("settings.json"))
}

#[tauri::command]
pub async fn settings_get(app: AppHandle) -> R<serde_json::Value> {
    let p = settings_file(&app)?;
    blocking(move || Ok(settings::read(&p))).await
}

/// Merges `patch` into settings.json and tells every window (`settings-changed`).
#[tauri::command]
pub async fn settings_update(app: AppHandle, patch: serde_json::Value) -> R<serde_json::Value> {
    let p = settings_file(&app)?;
    let v = blocking(move || settings::update(&p, &patch)).await?;
    let _ = app.emit("settings-changed", v.clone());
    Ok(v)
}

/// Opens settings.json in the default editor (creates it first).
#[tauri::command]
pub async fn settings_open_file(app: AppHandle) -> R<()> {
    let p = settings_file(&app)?;
    blocking(move || {
        if !p.exists() {
            settings::update(&p, &serde_json::json!({}))?;
        }
        open_path(&p)
    })
    .await
}

fn open_path(p: &std::path::Path) -> R<()> {
    #[cfg(target_os = "macos")]
    let ok = crate::commands::run_ok(std::process::Command::new("/usr/bin/open").arg("-t").arg(p));
    #[cfg(not(target_os = "macos"))]
    let ok = crate::commands::run_ok(std::process::Command::new("xdg-open").arg(p));
    if ok { Ok(()) } else { Err(format!("Could not open {}", p.display())) }
}

/// ⌘, : one Settings window, focused if already open. The UI renders it when label == "settings".
pub fn open_settings(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("settings") {
        let _ = w.unminimize();
        let _ = w.set_focus();
        return;
    }
    let b = WebviewWindowBuilder::new(app, "settings", tauri::WebviewUrl::default())
        .title("Settings")
        .inner_size(720.0, 560.0)
        .min_inner_size(640.0, 460.0)
        .resizable(true)
        .minimizable(false)
        .maximizable(false)
        .center();
    #[cfg(target_os = "macos")]
    let b = b.title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true);
    if let Err(e) = b.build() {
        eprintln!("settings window: {e}");
    }
}

#[tauri::command]
pub async fn open_settings_cmd(app: AppHandle) {
    open_settings(&app);
}

// ---- `glance` command + Finder Quick Action ----

const CLI_LINK: &str = "/usr/local/bin/glance";

fn cli_script(bundle_id: &str) -> String {
    format!(
        "#!/bin/sh\n# glance: open folders in Glance. Usage: glance [folder ...] (default: .)\n\
[ $# -eq 0 ] && set -- .\n\
for p in \"$@\"; do\n  if [ -e \"$p\" ]; then\n    d=$(cd \"$p\" 2>/dev/null && pwd -P) || d=$(cd \"$(dirname \"$p\")\" && pwd -P)\n    open -b {bundle_id} \"$d\"\n  else\n    echo \"glance: $p: no such file or folder\" >&2\n  fi\ndone\n"
    )
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Integrations {
    cli_installed: bool,
    finder_installed: bool,
}

fn finder_workflow() -> Option<PathBuf> {
    std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library/Services/Open in Glance.workflow"))
}

#[tauri::command]
pub async fn integrations_status() -> R<Integrations> {
    Ok(Integrations {
        cli_installed: std::fs::read_link(CLI_LINK).is_ok() || std::path::Path::new(CLI_LINK).exists(),
        finder_installed: finder_workflow().is_some_and(|p| p.exists()),
    })
}

fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

/// Writes the script to the app data folder and links /usr/local/bin/glance to it. macOS asks
/// for an administrator password (one system prompt) because /usr/local/bin is protected.
#[tauri::command]
pub async fn install_cli(app: AppHandle) -> R<()> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("bin");
    let id = app.config().identifier.clone();
    blocking(move || {
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let script = dir.join("glance");
        std::fs::write(&script, cli_script(&id)).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
        }
        let sh = format!("mkdir -p /usr/local/bin && ln -sf {} {}", sh_quote(&script.to_string_lossy()), CLI_LINK);
        let osa = format!("do shell script \"{}\" with administrator privileges", sh.replace('\\', "\\\\").replace('"', "\\\""));
        let out = std::process::Command::new("/usr/bin/osascript").arg("-e").arg(osa).output().map_err(|e| e.to_string())?;
        if out.status.success() {
            Ok(())
        } else {
            let e = String::from_utf8_lossy(&out.stderr);
            Err(if e.contains("-128") { "Cancelled.".into() } else { format!("Could not install the glance command: {}", e.trim()) })
        }
    })
    .await
}

/// Adds "Open in Glance" to Finder's right-click > Quick Actions (a tiny Automator service in
/// ~/Library/Services; no admin rights, removable from System Settings > Extensions).
#[tauri::command]
pub async fn install_finder_action(app: AppHandle) -> R<()> {
    let id = app.config().identifier.clone();
    blocking(move || {
        let wf = finder_workflow().ok_or("No home folder.")?;
        let c = wf.join("Contents");
        std::fs::create_dir_all(&c).map_err(|e| e.to_string())?;
        std::fs::write(c.join("Info.plist"), WORKFLOW_INFO).map_err(|e| e.to_string())?;
        let cmd = format!("for f in \"$@\"; do open -b {id} \"$f\"; done");
        let doc = WORKFLOW_DOC.replace("__CMD__", &cmd.replace('&', "&amp;").replace('<', "&lt;").replace('"', "&quot;"));
        std::fs::write(c.join("document.wflow"), doc).map_err(|e| e.to_string())?;
        #[cfg(target_os = "macos")]
        let _ = std::process::Command::new("/System/Library/CoreServices/pbs").arg("-flush").status();
        Ok(())
    })
    .await
}

const WORKFLOW_INFO: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>NSServices</key>
	<array>
		<dict>
			<key>NSMenuItem</key>
			<dict><key>default</key><string>Open in Glance</string></dict>
			<key>NSMessage</key>
			<string>runWorkflowAsService</string>
			<key>NSRequiredContext</key>
			<dict><key>NSApplicationIdentifier</key><string>com.apple.finder</string></dict>
			<key>NSSendFileTypes</key>
			<array><string>public.folder</string><string>public.item</string></array>
		</dict>
	</array>
</dict>
</plist>
"#;

const WORKFLOW_DOC: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>AMApplicationBuild</key><string>523</string>
	<key>AMApplicationVersion</key><string>2.10</string>
	<key>AMDocumentVersion</key><string>2</string>
	<key>actions</key>
	<array>
		<dict>
			<key>action</key>
			<dict>
				<key>AMAccepts</key>
				<dict><key>Container</key><string>List</string><key>Optional</key><true/><key>Types</key><array><string>com.apple.cocoa.string</string></array></dict>
				<key>AMActionVersion</key><string>2.0.3</string>
				<key>AMApplication</key><array><string>Automator</string></array>
				<key>AMParameterProperties</key>
				<dict><key>COMMAND_STRING</key><dict/><key>CheckedForUserDefaultShell</key><dict/><key>inputMethod</key><dict/><key>shell</key><dict/><key>source</key><dict/></dict>
				<key>AMProvides</key>
				<dict><key>Container</key><string>List</string><key>Types</key><array><string>com.apple.cocoa.string</string></array></dict>
				<key>ActionBundlePath</key><string>/System/Library/Automator/Run Shell Script.action</string>
				<key>ActionName</key><string>Run Shell Script</string>
				<key>ActionParameters</key>
				<dict>
					<key>COMMAND_STRING</key><string>__CMD__</string>
					<key>CheckedForUserDefaultShell</key><true/>
					<key>inputMethod</key><integer>1</integer>
					<key>shell</key><string>/bin/sh</string>
					<key>source</key><string></string>
				</dict>
				<key>BundleIdentifier</key><string>com.apple.RunShellScript</string>
				<key>CFBundleVersion</key><string>2.0.3</string>
				<key>CanShowSelectedItemsWhenRun</key><false/>
				<key>CanShowWhenRun</key><true/>
				<key>Category</key><array><string>AMCategoryUtilities</string></array>
				<key>Class Name</key><string>RunShellScriptAction</string>
				<key>InputUUID</key><string>A1B2C3D4-0000-4000-8000-000000000001</string>
				<key>Keywords</key><array><string>Shell</string><string>Script</string></array>
				<key>OutputUUID</key><string>A1B2C3D4-0000-4000-8000-000000000002</string>
				<key>UUID</key><string>A1B2C3D4-0000-4000-8000-000000000003</string>
				<key>UnlocalizedApplications</key><array><string>Automator</string></array>
				<key>arguments</key><dict/>
				<key>isViewVisible</key><integer>1</integer>
				<key>location</key><string>309.000000:253.000000</string>
			</dict>
			<key>isViewVisible</key><integer>1</integer>
		</dict>
	</array>
	<key>connectors</key><dict/>
	<key>workflowMetaData</key>
	<dict>
		<key>applicationBundleIDsByPath</key><dict/>
		<key>applicationPaths</key><array/>
		<key>inputTypeIdentifier</key><string>com.apple.Automator.fileSystemObject</string>
		<key>outputTypeIdentifier</key><string>com.apple.Automator.nothing</string>
		<key>presentationMode</key><integer>15</integer>
		<key>processesInput</key><false/>
		<key>serviceApplicationBundleID</key><string>com.apple.finder</string>
		<key>serviceApplicationPath</key><string>/System/Library/CoreServices/Finder.app</string>
		<key>serviceInputTypeIdentifier</key><string>com.apple.Automator.fileSystemObject</string>
		<key>serviceOutputTypeIdentifier</key><string>com.apple.Automator.nothing</string>
		<key>serviceProcessesInput</key><false/>
		<key>systemImageName</key><string>NSActionTemplate</string>
		<key>useAutomaticInputType</key><false/>
		<key>workflowTypeIdentifier</key><string>com.apple.Automator.servicesMenu</string>
	</dict>
</dict>
</plist>
"#;

// ---- Folders handed over by Finder / `glance` / the Dock ----

/// Folder waiting for a window's UI to pick it up (label → path).
#[derive(Default)]
pub struct PendingOpen(pub Mutex<HashMap<String, String>>);

/// The UI calls this on start and on `open-path`; returns the folder to open, once.
#[tauri::command]
pub fn take_open_path(window: WebviewWindow, pending: State<'_, PendingOpen>) -> Option<String> {
    pending.0.lock().ok()?.remove(window.label())
}

/// Each folder goes to a window with no repo open (main first), else a new window.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn open_paths(app: &AppHandle, paths: Vec<PathBuf>) {
    for p in paths {
        let dir = if p.is_dir() { p } else { match p.parent() { Some(d) => d.to_path_buf(), None => continue } };
        let path = dir.to_string_lossy().into_owned();
        let state = app.state::<AppState>();
        let pending = app.state::<PendingOpen>();
        let free = {
            let taken = pending.0.lock().map(|m| m.keys().cloned().collect::<Vec<_>>()).unwrap_or_default();
            let mut labels: Vec<String> = app.webview_windows().into_keys().filter(|l| l != "settings").collect();
            labels.sort_by_key(|l| l != "main");
            labels.into_iter().find(|l| !state.has_repo(l) && !taken.contains(l))
        };
        let label = match free {
            Some(l) => l,
            None => match crate::new_window(app) {
                Some(l) => l,
                None => continue,
            },
        };
        if let Ok(mut m) = pending.0.lock() {
            m.insert(label.clone(), path);
        }
        let _ = app.emit_to(label.as_str(), "open-path", ());
        if let Some(w) = app.get_webview_window(&label) {
            let _ = w.set_focus();
        }
    }
}

// ---- First run + Welcome ----

/// "Git found": the version line (e.g. "git version 2.45.1"), or an error saying how to install it.
#[tauri::command]
pub async fn git_version() -> R<String> {
    blocking(|| {
        glance_core::git::resolve::check_git()?;
        let dir = std::env::temp_dir();
        Ok(glance_core::git::git(&dir).arg("--version").run_string()?.trim().to_string())
    })
    .await
}

/// Clone `url` into `parent`/<name>; returns the new folder (then opened like any folder).
#[tauri::command]
pub async fn clone_repo(url: String, parent: String) -> R<String> {
    blocking(move || {
        let url = url.trim().to_string();
        if url.is_empty() || url.starts_with('-') || url.chars().any(char::is_whitespace) {
            return Err("Enter a repository URL.".into());
        }
        let name = url.trim_end_matches('/').trim_end_matches(".git").rsplit(['/', ':']).next().unwrap_or("").to_string();
        if name.is_empty() || name == "." || name == ".." {
            return Err("Couldn't work out a folder name from that URL.".into());
        }
        let parent = PathBuf::from(parent);
        if !parent.is_dir() {
            return Err("Choose a folder to clone into.".into());
        }
        let dest = parent.join(&name);
        if dest.exists() {
            return Err(format!("{} already exists.", dest.display()));
        }
        glance_core::git::git(&parent)
            .args(["clone", "--", &url])
            .arg(&dest)
            .network()
            .timeout(std::time::Duration::from_secs(600))
            .run_combined()?;
        Ok(dest.to_string_lossy().into_owned())
    })
    .await
}
