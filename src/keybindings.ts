// Shortcuts arrive mostly as native menu events (see CONTRACT.md). ⌘F, ⌃G, ⌘↵ and
// F7 inside a diff are handled by CodeMirror / components directly.
import { api, onMenu, type MenuId } from './ipc';
import { useStore } from './store';
import { toggleMdMode } from './editor/markdownMode';
import { requestCloseTab, runHistory, saveActive, saveAll, toggleAutoSave } from './editing';
import { newEntry } from './views/explorerOps';
import { newTerminal, toggleTerminal } from './terminal/termState';
import { goToDefinitionAtCursor } from './editor/goToDefinition';
import { goBack, goForward } from './nav';
import { fetchNow, openNewBranch, undoLastCommit } from './gitActions';
import { showHistory } from './views/historyState';

/** Hooks registered by the currently mounted DiffView. */
export const diffNav: { next: (() => void) | null; prev: (() => void) | null } = { next: null, prev: null };

let lastNav = 0;
/** Dedupe: F7 may reach both the native menu and the webview. */
export function runDiffNav(dir: 'next' | 'prev') {
  const now = performance.now();
  if (now - lastNav < 60) return;
  lastNav = now;
  diffNav[dir]?.();
}

export function handleMenu(id: MenuId) {
  const s = useStore.getState();
  switch (id) {
    case 'open-folder': void s.openFolder(); break;
    case 'quick-open': if (s.repo) s.setOverlay(s.overlay === 'quickOpen' ? null : 'quickOpen'); break;
    case 'view-explorer': s.showView('explorer'); break;
    case 'view-search':
      s.showView('search');
      setTimeout(() => (document.querySelector('.search-input') as HTMLInputElement | null)?.select(), 0);
      break;
    case 'view-scm':
      s.showView('scm');
      setTimeout(() => (document.querySelector('.commit-input') as HTMLTextAreaElement | null)?.focus(), 0);
      break;
    case 'view-history': if (s.repo?.git) showHistory(null); break;
    case 'toggle-sidebar': s.toggleSidebar(); break;
    case 'close-tab': void requestCloseTab(); break;
    case 'prev-tab': s.cycleTab(-1); break;
    case 'next-tab': s.cycleTab(1); break;
    case 'next-change': runDiffNav('next'); break;
    case 'prev-change': runDiffNav('prev'); break;
    case 'toggle-diff-mode': s.toggleDiffMode(); break;
    case 'open-terminal': if (s.repo) void api.openInTerminal().catch(() => {}); break;
    case 'md-preview': toggleMdMode('preview'); break;
    case 'md-preview-side': toggleMdMode('split'); break;
    case 'save': saveActive(); break;
    case 'save-all': void saveAll(); break;
    case 'new-file': if (s.repo) newEntry('newFile'); break;
    case 'new-folder': if (s.repo) newEntry('newFolder'); break;
    case 'toggle-auto-save': toggleAutoSave(); break;
    case 'toggle-read-only': s.toggleReadOnly(); break;
    case 'toggle-inline-blame':
      s.toggleInlineBlame();
      s.toast(`Line history ${useStore.getState().inlineBlame ? 'on' : 'off'}`, 'info');
      break;
    case 'undo': runHistory('undo'); break;
    case 'redo': runHistory('redo'); break;
    case 'toggle-terminal': toggleTerminal(); break;
    case 'new-terminal': if (s.repo) newTerminal(); break;
    case 'go-to-definition': goToDefinitionAtCursor(); break;
    case 'go-back': goBack(); break;
    case 'go-forward': goForward(); break;
    case 'fetch': if (s.repo?.git) void fetchNow(); break;
    case 'undo-last-commit': void undoLastCommit(); break;
    case 'new-branch': openNewBranch(); break;
  }
}

/** Key event aimed at the built-in terminal (xterm's hidden textarea). */
const inTerminal = (e: KeyboardEvent) => !!(e.target as Element | null)?.closest?.('.xterm');

const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** Browser-only fallback (e.g. `npm run dev` outside Tauri) — the native menu owns these in the app. */
function fallbackKeys(e: KeyboardEvent) {
  const mod = e.metaKey;
  const k = e.key.toLowerCase();
  let id: MenuId | null = null;
  if (mod && !e.shiftKey && k === 'o') id = 'open-folder';
  else if (mod && !e.shiftKey && k === 'p') id = 'quick-open';
  else if (mod && e.shiftKey && k === 'e') id = 'view-explorer';
  else if (mod && e.shiftKey && k === 'f') id = 'view-search';
  else if (e.ctrlKey && e.shiftKey && k === 'g') id = 'view-scm';
  else if (mod && e.shiftKey && k === 'h') id = 'view-history';
  else if (mod && !e.shiftKey && k === 'b') id = 'toggle-sidebar';
  else if (mod && !e.shiftKey && k === 'w') id = 'close-tab';
  else if (mod && e.shiftKey && (e.code === 'BracketLeft')) id = 'prev-tab';
  else if (mod && e.shiftKey && (e.code === 'BracketRight')) id = 'next-tab';
  else if (mod && e.shiftKey && k === 'v') id = 'md-preview';
  else if (mod && e.altKey && e.code === 'KeyS') id = 'save-all';
  else if (mod && !e.shiftKey && k === 's') id = 'save';
  else if (mod && !e.shiftKey && k === 'n') id = 'new-file';
  else if (e.ctrlKey && e.code === 'Backquote') id = e.shiftKey ? 'new-terminal' : 'toggle-terminal';
  else if (e.key === 'F12' && !mod) id = 'go-to-definition';
  else if (e.ctrlKey && !mod && e.code === 'Minus') id = e.shiftKey ? 'go-forward' : 'go-back';
  if (id) { e.preventDefault(); handleMenu(id); }
}

export function installKeybindings(): () => void {
  let unlisten: (() => void) | null = null;
  let disposed = false;
  if (inTauri) {
    onMenu(handleMenu).then((u) => { if (disposed) u(); else unlisten = u; }).catch(() => {});
  } else {
    window.addEventListener('keydown', fallbackKeys);
  }
  // F7 / ⇧F7 anywhere in the window (dedupe guards against the menu also firing).
  const f7 = (e: KeyboardEvent) => {
    if (e.key === 'F7' && !inTerminal(e)) { e.preventDefault(); runDiffNav(e.shiftKey ? 'prev' : 'next'); }
  };
  window.addEventListener('keydown', f7);
  // ⌘K V chord (Open Preview to the Side). Capture phase so CodeMirror doesn't see the keys.
  let chordAt = 0;
  const chord = (e: KeyboardEvent) => {
    if (['Meta', 'Shift', 'Control', 'Alt'].includes(e.key)) return;
    // In the terminal ⌘K means Clear (handled by xterm), so no chord there.
    if (inTerminal(e)) { chordAt = 0; return; }
    const k = e.key.toLowerCase();
    if (chordAt && performance.now() - chordAt < 2000) {
      chordAt = 0;
      if (k === 'v' && !e.shiftKey && !e.altKey && !e.ctrlKey) {
        e.preventDefault(); e.stopPropagation();
        handleMenu('md-preview-side');
      }
      return;
    }
    chordAt = 0;
    if (e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey && k === 'k') {
      e.preventDefault(); e.stopPropagation();
      chordAt = performance.now();
    }
  };
  window.addEventListener('keydown', chord, true);
  // Mouse side buttons: Back / Forward (M20).
  const sideButtons = (e: MouseEvent) => {
    if (e.button === 3) { e.preventDefault(); goBack(); }
    else if (e.button === 4) { e.preventDefault(); goForward(); }
  };
  window.addEventListener('mouseup', sideButtons);
  return () => {
    window.removeEventListener('mouseup', sideButtons);
    disposed = true;
    unlisten?.();
    window.removeEventListener('keydown', fallbackKeys);
    window.removeEventListener('keydown', f7);
    window.removeEventListener('keydown', chord, true);
  };
}
