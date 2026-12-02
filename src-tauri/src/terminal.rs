//! Built-in terminal commands (M11). PTY logic lives in glance_core::pty.
use crate::commands::AppState;
use glance_core::pty::{resolve_shell, Pty, SpawnOpts};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

struct Session {
    label: String,
    pty: Arc<Pty>,
}

#[derive(Default)]
pub struct Terminals {
    next: AtomicU32,
    sessions: Mutex<HashMap<u32, Session>>,
}

#[derive(Clone, serde::Serialize)]
struct ExitPayload {
    id: u32,
    code: Option<i32>,
}

type R<T> = Result<T, String>;

/// Kill sessions in parallel; each takes up to ~1 s if SIGHUP is ignored.
fn kill_all(ptys: Vec<Arc<Pty>>) {
    let handles: Vec<_> = ptys.into_iter().map(|p| std::thread::spawn(move || p.kill())).collect();
    for h in handles {
        let _ = h.join();
    }
}

impl Terminals {
    fn get(&self, id: u32) -> R<Arc<Pty>> {
        self.sessions
            .lock()
            .map_err(|_| "Internal state error".to_string())?
            .get(&id)
            .map(|s| s.pty.clone())
            .ok_or_else(|| "No such terminal.".to_string())
    }

    fn take(&self, pred: impl Fn(&Session) -> bool) -> Vec<Arc<Pty>> {
        let Ok(mut m) = self.sessions.lock() else { return Vec::new() };
        let ids: Vec<u32> = m.iter().filter(|(_, s)| pred(s)).map(|(id, _)| *id).collect();
        ids.into_iter().filter_map(|id| m.remove(&id)).map(|s| s.pty).collect()
    }

    /// Ids of this window's sessions whose foreground process isn't the shell.
    pub fn busy_ids(&self, label: &str) -> Vec<u32> {
        let ptys: Vec<(u32, Arc<Pty>)> = match self.sessions.lock() {
            Ok(m) => m.iter().filter(|(_, s)| s.label == label).map(|(id, s)| (*id, s.pty.clone())).collect(),
            Err(_) => return Vec::new(),
        };
        let mut ids: Vec<u32> = ptys.into_iter().filter(|(_, p)| p.busy()).map(|(id, _)| id).collect();
        ids.sort();
        ids
    }

    pub fn has_busy(&self, label: &str) -> bool {
        !self.busy_ids(label).is_empty()
    }

    /// Window closed: kill its sessions in the background.
    pub fn kill_window(&self, label: &str) {
        let ptys = self.take(|s| s.label == label);
        if !ptys.is_empty() {
            std::thread::spawn(move || kill_all(ptys));
        }
    }

    /// App exit: kill every session and wait (≤ ~1 s).
    pub fn kill_everything(&self) {
        kill_all(self.take(|_| true));
    }
}

fn home() -> PathBuf {
    std::env::var_os("HOME").map(PathBuf::from).filter(|p| p.is_dir()).unwrap_or_else(|| PathBuf::from("/"))
}

#[tauri::command]
pub async fn terminal_spawn(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    terms: State<'_, Terminals>,
    cols: u16,
    rows: u16,
    on_data: Channel<InvokeResponseBody>,
) -> R<u32> {
    let cwd = state.root(&window).ok().filter(|p| p.is_dir()).unwrap_or_else(home);
    let label = window.label().to_string();
    let id = terms.next.fetch_add(1, Ordering::Relaxed) + 1;
    let app2 = app.clone();
    let label2 = label.clone();
    let pty = tauri::async_runtime::spawn_blocking(move || {
        let shell = resolve_shell(std::env::var("SHELL").ok().as_deref());
        Pty::spawn(
            SpawnOpts { shell: &shell, args: &["-l"], cwd: &cwd, cols, rows },
            move |bytes| {
                let _ = on_data.send(InvokeResponseBody::Raw(bytes));
            },
            move |code| {
                // Drop our entry first (Pty::kill skips joining its own thread).
                let removed = app2.state::<Terminals>().sessions.lock().ok().and_then(|mut m| m.remove(&id));
                drop(removed);
                let _ = app2.emit_to(label2.as_str(), "terminal-exit", ExitPayload { id, code });
            },
        )
    })
    .await
    .map_err(|e| e.to_string())??;
    let pty = Arc::new(pty);
    let mut m = terms.sessions.lock().map_err(|_| "Internal state error".to_string())?;
    // If the shell died before we got here, on_exit already ran; don't keep a dead entry.
    if !pty.has_exited() {
        m.insert(id, Session { label, pty });
    }
    Ok(id)
}

#[tauri::command]
pub fn terminal_write(terms: State<'_, Terminals>, id: u32, data: String) -> R<()> {
    terms.get(id)?.write(data.as_bytes())
}

#[tauri::command]
pub fn terminal_resize(terms: State<'_, Terminals>, id: u32, cols: u16, rows: u16) -> R<()> {
    terms.get(id)?.resize(cols, rows)
}

#[tauri::command]
pub async fn terminal_kill(terms: State<'_, Terminals>, id: u32) -> R<()> {
    let pty = terms.sessions.lock().map_err(|_| "Internal state error".to_string())?.remove(&id);
    if let Some(s) = pty {
        tauri::async_runtime::spawn_blocking(move || s.pty.kill()).await.map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn terminal_busy(window: WebviewWindow, terms: State<'_, Terminals>) -> Vec<u32> {
    terms.busy_ids(window.label())
}
