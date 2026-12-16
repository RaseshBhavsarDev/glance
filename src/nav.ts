// M20: Back / Forward through Go to Definition jumps (like Cursor's ⌃- / ⌃⇧-). Per window:
// each window has its own JS context, so this history never leaks between windows.
import { create } from 'zustand';
import type { EditorView } from '@codemirror/view';
import { useStore } from './store';
import { activeEditor, viewPaths } from './editor/buffers';

export interface NavSpot { path: string; line: number; col: number }

const MAX = 50;

interface NavState {
  back: NavSpot[];
  forward: NavSpot[];
}

export const useNav = create<NavState>(() => ({ back: [], forward: [] }));

/** Where the cursor is in `view` (or the active editor) now. */
export function currentSpot(view: EditorView | null = activeEditor.view): NavSpot | null {
  if (!view) return null;
  const path = viewPaths.get(view);
  if (!path) return null;
  const head = view.state.selection.main.head;
  const line = view.state.doc.lineAt(head);
  return { path, line: line.number, col: head - line.from + 1 };
}

const same = (a: NavSpot, b: NavSpot) => a.path === b.path && a.line === b.line;

/** Remember `from` before jumping somewhere else. A new jump clears Forward. */
export function pushSpot(from: NavSpot | null) {
  if (!from) return;
  const { back } = useNav.getState();
  if (back.length && same(back[back.length - 1], from)) return;
  useNav.setState({ back: [...back, from].slice(-MAX), forward: [] });
}

function open(spot: NavSpot) {
  if (!useStore.getState().repo) return;
  useStore.getState().openFile(spot.path, { line: spot.line, col: spot.col, len: 0 });
}

export function goBack() {
  const { back, forward } = useNav.getState();
  const to = back[back.length - 1];
  if (!to) return;
  const here = currentSpot();
  useNav.setState({ back: back.slice(0, -1), forward: here ? [...forward, here].slice(-MAX) : forward });
  open(to);
}

export function goForward() {
  const { back, forward } = useNav.getState();
  const to = forward[forward.length - 1];
  if (!to) return;
  const here = currentSpot();
  useNav.setState({ forward: forward.slice(0, -1), back: here ? [...back, here].slice(-MAX) : back });
  open(to);
}

/** Forget history when another folder is opened in this window. */
export function resetNav() { useNav.setState({ back: [], forward: [] }); }
