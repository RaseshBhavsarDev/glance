//! Native menu. Custom items emit a `menu` event with their id (see CONTRACT.md).
use tauri::menu::{Menu, MenuItem, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Runtime};

pub const IDS: &[&str] = &[
    "open-folder",
    "quick-open",
    "view-explorer",
    "view-search",
    "view-scm",
    "toggle-sidebar",
    "close-tab",
    "prev-tab",
    "next-tab",
    "next-change",
    "prev-change",
    "go-to-definition",
    "go-back",
    "go-forward",
    "toggle-diff-mode",
    "open-terminal",
    "toggle-terminal",
    "new-terminal",
    "md-preview",
    "md-preview-side",
    "save",
    "save-all",
    "new-file",
    "new-folder",
    "toggle-auto-save",
    "toggle-read-only",
    "toggle-inline-blame",
    "undo",
    "redo",
    // 1.0
    "fetch",
    "view-history",
    "undo-last-commit",
    "new-branch",
];

fn item<R: Runtime>(app: &AppHandle<R>, id: &str, label: &str, accel: Option<&str>) -> tauri::Result<MenuItem<R>> {
    let mut b = MenuItemBuilder::with_id(id, label);
    if let Some(a) = accel {
        b = b.accelerator(a);
    }
    b.build(app)
}

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let app_menu = SubmenuBuilder::new(app, "Glance")
        // Custom About (our own sheet with version, credit and link), like Pipelines.
        .item(&item(app, "about", "About Glance", None)?)
        .item(&item(app, "check-updates", "Check for Updates…", None)?)
        .separator()
        .item(&item(app, "settings", "Settings…", Some("CmdOrCtrl+,"))?)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        // Not the predefined Quit: that bypasses ExitRequested (unsaved-changes check).
        .item(&item(app, "quit", "Quit Glance", Some("CmdOrCtrl+Q"))?)
        .build()?;

    let file = SubmenuBuilder::new(app, "File")
        .item(&item(app, "new-window", "New Window", Some("CmdOrCtrl+Shift+N"))?)
        .item(&item(app, "open-folder", "Open Folder…", Some("CmdOrCtrl+O"))?)
        .item(&item(app, "quick-open", "Go to File…", Some("CmdOrCtrl+P"))?)
        .separator()
        .item(&item(app, "new-file", "New File", Some("CmdOrCtrl+N"))?)
        .item(&item(app, "new-folder", "New Folder", None)?)
        .separator()
        .item(&item(app, "save", "Save", Some("CmdOrCtrl+S"))?)
        .item(&item(app, "save-all", "Save All", Some("Alt+CmdOrCtrl+S"))?)
        .item(&item(app, "toggle-auto-save", "Auto Save", None)?)
        .separator()
        .item(&item(app, "close-tab", "Close Tab", Some("CmdOrCtrl+W"))?)
        .item(&item(app, "close-window", "Close Window", Some("CmdOrCtrl+Shift+W"))?)
        .build()?;

    let edit = SubmenuBuilder::new(app, "Edit")
        // Custom (not predefined) so CodeMirror's own history handles them.
        .item(&item(app, "undo", "Undo", Some("CmdOrCtrl+Z"))?)
        .item(&item(app, "redo", "Redo", Some("CmdOrCtrl+Shift+Z"))?)
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;

    let view = SubmenuBuilder::new(app, "View")
        .item(&item(app, "view-explorer", "Explorer", Some("CmdOrCtrl+Shift+E"))?)
        .item(&item(app, "view-search", "Search", Some("CmdOrCtrl+Shift+F"))?)
        .item(&item(app, "view-scm", "Source Control", Some("Ctrl+Shift+G"))?)
        .separator()
        .item(&item(app, "toggle-sidebar", "Toggle Sidebar", Some("CmdOrCtrl+B"))?)
        .item(&item(app, "toggle-diff-mode", "Toggle Inline / Side-by-Side Diff", None)?)
        .item(&item(app, "md-preview", "Open Markdown Preview", Some("CmdOrCtrl+Shift+V"))?)
        .item(&item(app, "md-preview-side", "Open Markdown Preview to the Side (⌘K V)", None)?)
        .item(&item(app, "toggle-read-only", "Read-Only Mode", None)?)
        .item(&item(app, "toggle-inline-blame", "Line History", None)?)
        .separator()
        .item(&item(app, "toggle-terminal", "Terminal", Some("Ctrl+Backquote"))?)
        .item(&item(app, "new-terminal", "New Terminal", Some("Ctrl+Shift+Backquote"))?)
        .item(&item(app, "open-terminal", "Open in External Terminal", Some("CmdOrCtrl+Shift+C"))?)
        .separator()
        .fullscreen()
        .build()?;

    let go = SubmenuBuilder::new(app, "Go")
        .item(&item(app, "go-back", "Back", Some("Ctrl+Minus"))?)
        .item(&item(app, "go-forward", "Forward", Some("Ctrl+Shift+Minus"))?)
        .separator()
        .item(&item(app, "go-to-definition", "Go to Definition", Some("F12"))?)
        .separator()
        .item(&item(app, "prev-tab", "Previous Tab", Some("CmdOrCtrl+Shift+["))?)
        .item(&item(app, "next-tab", "Next Tab", Some("CmdOrCtrl+Shift+]"))?)
        .separator()
        .item(&item(app, "next-change", "Next Change", Some("F7"))?)
        .item(&item(app, "prev-change", "Previous Change", Some("Shift+F7"))?)
        .build()?;

    let git = SubmenuBuilder::new(app, "Git")
        .item(&item(app, "fetch", "Fetch", None)?)
        .item(&item(app, "view-history", "Show History", Some("CmdOrCtrl+Shift+H"))?)
        .item(&item(app, "new-branch", "New Branch…", None)?)
        .separator()
        .item(&item(app, "undo-last-commit", "Undo Last Commit", None)?)
        .build()?;

    let window = SubmenuBuilder::new(app, "Window")
        .minimize()
        .maximize()
        .separator()
        .bring_all_to_front()
        .build()?;

    Menu::with_items(app, &[&app_menu, &file, &edit, &view, &go, &git, &window])
}
