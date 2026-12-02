// M11 Built-in terminal: panel + session state. Tiny and xterm-free, so it can live in the main bundle;
// the xterm chunk (TerminalView) only loads once the panel is first opened.
import { create } from 'zustand';
import { api, onTerminalExit } from '../ipc';
import { useStore } from '../store';
import { activeEditor } from '../editor/buffers';

export interface TermSession {
  key: number;          // UI key (stable for the tab's life)
  n: number;            // title number: "zsh", "zsh 2", …
  id: number | null;    // Rust session id once spawned
  exited: boolean;
}

interface TermState {
  everOpened: boolean;
  open: boolean;
  maximized: boolean;
  height: number;
  sessions: TermSession[];
  activeKey: number | null;
}

const H_KEY = 'glance.terminalHeight';
function loadHeight(): number {
  try { const v = Number(localStorage.getItem(H_KEY)); if (v >= 80) return v; } catch { /* ignore */ }
  return 260;
}
export function saveHeight(h: number) {
  try { localStorage.setItem(H_KEY, String(Math.round(h))); } catch { /* ignore */ }
}

export const useTerm = create<TermState>(() => ({
  everOpened: false, open: false, maximized: false, height: loadHeight(), sessions: [], activeKey: null,
}));

/** Per-tab handles registered by mounted TerminalViews. */
export const termHandles = new Map<number, { focus(): void; write(s: string): void }>();

export const sessionTitle = (s: TermSession) => (s.n === 1 ? 'zsh' : `zsh ${s.n}`);

let keySeq = 1;
let exitListener = false;

function ensureExitListener() {
  if (exitListener || !('__TAURI_INTERNALS__' in window)) return;
  exitListener = true;
  void onTerminalExit(({ id, code }) => {
    const st = useTerm.getState();
    const s = st.sessions.find((x) => x.id === id);
    if (!s || s.exited) return;
    useTerm.setState({ sessions: st.sessions.map((x) => (x === s ? { ...x, exited: true } : x)) });
    termHandles.get(s.key)?.write(`\r\n[Process exited with code ${code ?? '?'}]\r\n`);
  }).catch(() => { exitListener = false; });
}

export function setSessionId(key: number, id: number) {
  useTerm.setState((st) => ({ sessions: st.sessions.map((x) => (x.key === key ? { ...x, id } : x)) }));
}

function focusActive() {
  const k = useTerm.getState().activeKey;
  if (k == null) return;
  // The view may still be loading (lazy chunk): it focuses itself on mount if active.
  requestAnimationFrame(() => termHandles.get(k)?.focus());
}

export function newTerminal() {
  ensureExitListener();
  const st = useTerm.getState();
  const used = new Set(st.sessions.map((s) => s.n));
  let n = 1;
  while (used.has(n)) n++;
  const s: TermSession = { key: keySeq++, n, id: null, exited: false };
  useTerm.setState({ everOpened: true, open: true, sessions: [...st.sessions, s], activeKey: s.key });
  focusActive();
}

export function setActiveTerminal(key: number) {
  useTerm.setState({ activeKey: key });
  focusActive();
}

function panelHasFocus() {
  return !!document.activeElement?.closest('.terminal-panel');
}

export function hidePanel() {
  const hadFocus = panelHasFocus();
  useTerm.setState({ open: false, maximized: false });
  if (hadFocus) activeEditor.view?.focus();
}

/** ⌃`: closed → open (spawning the first terminal) and focus; open but unfocused → focus; focused → hide. */
export function toggleTerminal() {
  if (!useStore.getState().repo) return;
  const st = useTerm.getState();
  if (!st.open) {
    if (!st.sessions.length) { newTerminal(); return; }
    useTerm.setState({ open: true });
    focusActive();
  } else if (!panelHasFocus()) {
    focusActive();
  } else {
    hidePanel();
  }
}

export function toggleMaximize() {
  useTerm.setState((st) => ({ maximized: !st.maximized }));
}

/** Close a terminal tab (kills the shell); asks first if something is running in it. */
export async function closeTerminal(key?: number | null) {
  const st = useTerm.getState();
  const s = st.sessions.find((x) => x.key === (key ?? st.activeKey));
  if (!s) return;
  if (s.id != null && !s.exited) {
    const busy = await api.terminalBusy().catch(() => [] as number[]);
    if (busy.includes(s.id)) {
      const r = await useStore.getState().ask({
        title: 'Terminate running process?',
        detail: `A process is still running in "${sessionTitle(s)}".`,
        buttons: [{ id: 'kill', label: 'Terminate', primary: true }, { id: 'cancel', label: 'Cancel' }],
      });
      if (r !== 'kill') return;
    }
  }
  // Unmounting the tab's TerminalView kills the shell.
  const cur = useTerm.getState();
  const idx = cur.sessions.findIndex((x) => x.key === s.key);
  if (idx < 0) return;
  const sessions = cur.sessions.filter((x) => x.key !== s.key);
  let activeKey = cur.activeKey;
  if (activeKey === s.key) activeKey = sessions[Math.min(idx, sessions.length - 1)]?.key ?? null;
  useTerm.setState({ sessions, activeKey });
  if (!sessions.length) hidePanel();
  else focusActive();
}

/** Number of sessions running a foreground process (for the close/quit prompt). */
export async function busyTerminalCount(): Promise<number> {
  const live = useTerm.getState().sessions.filter((s) => s.id != null && !s.exited);
  if (!live.length) return 0;
  const busy = await api.terminalBusy().catch(() => [] as number[]);
  return live.filter((s) => busy.includes(s.id!)).length;
}
