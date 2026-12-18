// M10 Light editing: save, conflicts, auto save, close/quit safety, undo/redo routing.
import { EditorView } from '@codemirror/view';
import type { Text } from '@codemirror/state';
import { redo, undo } from '@codemirror/commands';
import { api, errText, isConflict, onCloseRequested, onQuitRequested } from './ipc';
import { basename, isEditableTab, useStore } from './store';
import { busyTerminalCount } from './terminal/termState';
import {
  activeEditor, dirtyBufPaths, dropBuf, getBuf, isBufDirty, resetBuf, viewPaths,
} from './editor/buffers';

const AUTO_SAVE_MS = 1000;
const autoTimers = new Map<string, ReturnType<typeof setTimeout>>();
const saving = new Set<string>();

function cancelAutoSave(path: string) {
  const t = autoTimers.get(path);
  if (t) { clearTimeout(t); autoTimers.delete(path); }
}

function scheduleAutoSave(path: string) {
  cancelAutoSave(path);
  autoTimers.set(path, setTimeout(() => {
    autoTimers.delete(path);
    const s = useStore.getState();
    if (s.autoSave && !s.conflicts[path]) void savePath(path);
  }, AUTO_SAVE_MS));
}

/** Called for every doc change of an editable view. */
export function onDocChanged(path: string, doc: Text) {
  const b = getBuf(path);
  if (!b) return;
  b.doc = doc;
  const dirty = isBufDirty(b);
  const s = useStore.getState();
  s.markDirty(path, dirty);
  if (dirty && s.autoSave && !s.conflicts[path]) scheduleAutoSave(path);
  else if (!dirty) cancelAutoSave(path);
}

/** Update listener for editable views (path comes from `viewPaths`, so renames are safe). */
export const editTracker = EditorView.updateListener.of((u) => {
  if (!u.docChanged) return;
  const p = viewPaths.get(u.view);
  if (p) onDocChanged(p, u.state.doc);
});

/** Keep the loaded tab data of `path` in line with what was just written (no reload). */
function patchSaved(path: string, content: string, hash: string) {
  const s = useStore.getState();
  useStore.setState({
    tabs: s.tabs.map((t) => {
      if (t.path !== path || !isEditableTab(t) || !t.loaded) return t;
      if (t.kind === 'file' && t.content?.kind === 'text') return { ...t, content: { kind: 'text', content, hash } };
      if (t.kind === 'diff' && t.diff) return { ...t, diff: { ...t.diff, modified: { kind: 'text', content, hash } } };
      return t;
    }),
  });
}

/** Save one buffer. `overwrite` skips the conflict check. Returns false if not saved. */
export async function savePath(path: string, overwrite = false): Promise<boolean> {
  const b = getBuf(path);
  if (!b) return true;
  if (!overwrite && !isBufDirty(b)) return true;
  if (saving.has(path)) return false;
  saving.add(path);
  cancelAutoSave(path);
  const doc = b.doc;
  const content = doc.toString();
  const s = useStore.getState();
  try {
    const { hash } = await api.writeFile(path, content, overwrite ? null : b.savedHash);
    const cur = getBuf(path);
    if (cur) {
      cur.savedDoc = doc;
      cur.savedHash = hash;
      s.markDirty(path, isBufDirty(cur));
    }
    s.setConflict(path, null);
    patchSaved(path, content, hash);
    return true;
  } catch (e) {
    if (isConflict(e)) s.setConflict(path, { kind: 'save' });
    else s.toast(errText(e), 'error');
    return false;
  } finally {
    saving.delete(path);
  }
}

function activeTab() {
  const s = useStore.getState();
  return s.tabs.find((t) => t.id === s.activeId) ?? null;
}

export function saveActive() {
  const t = activeTab();
  if (t && isEditableTab(t)) void savePath(t.path);
}

export async function saveAll(): Promise<boolean> {
  const results = await Promise.all(dirtyBufPaths().map((p) => savePath(p)));
  return results.every(Boolean);
}

// ---- Conflict bar actions ----

export function overwrite(path: string) { void savePath(path, true); }

export function keepMine(path: string) {
  const s = useStore.getState();
  const c = s.conflicts[path];
  const b = getBuf(path);
  // Base the buffer on the disk version we saw, so the next save overwrites it deliberately.
  if (b && c && c.diskHash !== undefined) b.savedHash = c.diskHash;
  s.setConflict(path, null);
}

export async function loadTheirs(path: string) {
  const s = useStore.getState();
  let r;
  try { r = await api.readFile(path); } catch { return; }
  cancelAutoSave(path);
  if (r.kind === 'text') resetBuf(path, r.content, r.hash);
  else if (r.kind === 'missing') resetBuf(path, '', null);
  else dropBuf(path);
  s.setConflict(path, null);
  s.markDirty(path, false);
  for (const t of useStore.getState().tabs) {
    if (t.path === path && t.loaded) void useStore.getState().loadTab(t.id);
  }
}

// ---- Close safety ----

const SAVE_DETAIL = "Your changes will be lost if you don't save them.";

/** Close a tab, asking Save / Don't Save / Cancel when it holds the only copy of unsaved edits. */
export async function requestCloseTab(id?: string | null) {
  const s = useStore.getState();
  const t = s.tabs.find((x) => x.id === (id ?? s.activeId));
  if (!t) return;
  const shared = s.tabs.some((x) => x.id !== t.id && x.path === t.path && isEditableTab(x));
  if (t.dirty && !shared) {
    const r = await s.ask({
      title: `Do you want to save the changes you made to ${basename(t.path)}?`,
      detail: SAVE_DETAIL,
      buttons: [
        { id: 'save', label: 'Save', primary: true },
        { id: 'dont', label: "Don't Save" },
        { id: 'cancel', label: 'Cancel' },
      ],
    });
    if (r == null) return;
    if (r === 'save' && !(await savePath(t.path))) return;
    if (r === 'dont') cancelAutoSave(t.path);
  }
  useStore.getState().closeTab(t.id);
}

let resolving = false;

/** Window close / app quit with unsaved changes (Rust asked first; see CONTRACT.md M10). */
async function resolveUnsaved(kind: 'close' | 'quit') {
  if (resolving) return;
  resolving = true;
  try {
    const paths = dirtyBufPaths();
    const busy = await busyTerminalCount();
    const busyText = busy ? `${busy} terminal${busy === 1 ? ' is' : 's are'} still running a process.` : '';
    if (paths.length) {
      const r = await useStore.getState().ask({
        title: paths.length === 1
          ? `Do you want to save the changes you made to ${basename(paths[0])}?`
          : `Do you want to save the changes you made to ${paths.length} files?`,
        detail: busy ? `${SAVE_DETAIL} ${busyText} It will be terminated.` : SAVE_DETAIL,
        buttons: [
          { id: 'save', label: paths.length === 1 ? 'Save' : 'Save All', primary: true },
          { id: 'dont', label: "Don't Save" },
          { id: 'cancel', label: 'Cancel' },
        ],
      });
      if (r == null) return;
      if (r === 'save' && !(await saveAll())) return; // e.g. a conflict: the bar explains
    } else if (busy) {
      const r = await useStore.getState().ask({
        title: busyText,
        detail: `Do you want to terminate ${busy === 1 ? 'it' : 'them'} and ${kind === 'close' ? 'close the window' : 'quit'}?`,
        buttons: [{ id: 'kill', label: 'Terminate', primary: true }, { id: 'cancel', label: 'Cancel' }],
      });
      if (r !== 'kill') return;
    }
    await (kind === 'close' ? api.confirmClose() : api.confirmQuit()).catch(() => {});
  } finally {
    resolving = false;
  }
}

// ---- Undo / Redo menu items (they replace the predefined ones) ----

function isTextInput(el: Element | null): boolean {
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
}

export function runHistory(which: 'undo' | 'redo') {
  const el = document.activeElement;
  if (el?.closest('.xterm')) return; // terminal: no editor undo
  if (isTextInput(el)) { document.execCommand(which); return; }
  const v = activeEditor.view;
  if (v && v.dom.isConnected) { (which === 'undo' ? undo : redo)(v); v.focus(); }
}

// ---- Setup ----

/** Start (or stop) Auto Save timers for the current dirty buffers. */
export function applyAutoSave(on: boolean) {
  if (on) for (const p of dirtyBufPaths()) scheduleAutoSave(p);
  else for (const p of [...autoTimers.keys()]) cancelAutoSave(p);
}

export function toggleAutoSave() {
  const s = useStore.getState();
  s.toggleAutoSave();
  applyAutoSave(useStore.getState().autoSave);
  s.toast(`Auto Save ${useStore.getState().autoSave ? 'on' : 'off'}`, 'info');
}

/** Installs close/quit listeners and keeps Rust's per-window dirty flag in sync. */
export function installEditing(): () => void {
  const inTauri = '__TAURI_INTERNALS__' in window;
  let last = false;
  const unsub = useStore.subscribe((st, prev) => {
    if (st.tabs === prev.tabs) return;
    const any = st.tabs.some((t) => t.dirty);
    if (any === last) return;
    last = any;
    if (inTauri) void api.setDirty(any).catch(() => {});
  });
  const uns: (() => void)[] = [];
  let disposed = false;
  const keep = (p: Promise<() => void>) => p.then((u) => { if (disposed) u(); else uns.push(u); }).catch(() => {});
  if (inTauri) {
    void keep(onCloseRequested(() => void resolveUnsaved('close')));
    void keep(onQuitRequested(() => void resolveUnsaved('quit')));
  } else {
    // Browser dev fallback: the native prompt is the best we can do.
    const bu = (e: BeforeUnloadEvent) => { if (dirtyBufPaths().length) e.preventDefault(); };
    window.addEventListener('beforeunload', bu);
    uns.push(() => window.removeEventListener('beforeunload', bu));
  }
  return () => { disposed = true; unsub(); uns.forEach((u) => u()); };
}
