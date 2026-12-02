// M10: per-path edit buffers and per-tab editor states. No store import (store.ts imports this).
//
// A buffer exists for each path that has a loaded editable tab (file tab or working-tree diff tab).
// File and diff tabs of the same path share it, so both show the same unsaved text and save the
// same way. `savedDoc`/`savedHash` describe the version on disk the edits are based on.
import { Text, type EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

export interface Buf {
  savedDoc: Text;
  savedHash: string | null;
  doc: Text;
}

const bufs = new Map<string, Buf>();

/** Editor state (doc + undo history + selection) of loaded file tabs that are not on screen. */
export const tabStates = new Map<string, EditorState>();

/** Which buffer path an editable view writes to (views are re-created on tab rename). */
export const viewPaths = new WeakMap<EditorView, string>();

/** Most recently mounted/focused editor view (target of the Undo/Redo menu items). */
export const activeEditor: { view: EditorView | null } = { view: null };

export function textToDoc(s: string): Text {
  return Text.of(s.split(/\r\n?|\n/));
}

export function getBuf(path: string): Buf | undefined { return bufs.get(path); }

export function isBufDirty(b: Buf): boolean {
  if (b.doc === b.savedDoc) return false;
  return b.doc.length !== b.savedDoc.length || !b.doc.eq(b.savedDoc);
}

export function isPathDirty(path: string): boolean {
  const b = bufs.get(path);
  return !!b && isBufDirty(b);
}

/**
 * Record freshly read disk content. Creates the buffer if needed; an unsaved (dirty) buffer is
 * left alone (the caller decides about conflicts).
 */
export function syncBuf(path: string, text: string, hash: string): Buf {
  const b = bufs.get(path);
  if (!b) {
    const d = textToDoc(text);
    const nb = { savedDoc: d, doc: d, savedHash: hash };
    bufs.set(path, nb);
    return nb;
  }
  if (isBufDirty(b) || b.savedHash === hash) return b;
  const d = textToDoc(text);
  b.savedDoc = d; b.doc = d; b.savedHash = hash;
  return b;
}

/** Replace the buffer with disk content (Load theirs). */
export function resetBuf(path: string, text: string, hash: string | null) {
  const d = textToDoc(text);
  bufs.set(path, { savedDoc: d, doc: d, savedHash: hash });
}

export function dropBuf(path: string) { bufs.delete(path); }

export function dirtyBufPaths(): string[] {
  const out: string[] = [];
  for (const [p, b] of bufs) if (isBufDirty(b)) out.push(p);
  return out;
}

/** Move buffers of `from` (file or folder) to `to`. */
export function renameBufs(from: string, to: string) {
  for (const [p, b] of [...bufs]) {
    if (p === from || p.startsWith(`${from}/`)) {
      bufs.delete(p);
      bufs.set(to + p.slice(from.length), b);
    }
  }
}

export function clearBuffers() {
  bufs.clear();
  tabStates.clear();
}
