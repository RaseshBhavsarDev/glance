// 1.0 "2 of 5" change counter for the diff toolbar. The mounted DiffView publishes the change the
// cursor is on (F7 / ⇧F7 move the cursor to a change's start); EditorArea reads it.
import { useSyncExternalStore } from 'react';

export type DiffCount = { index: number; total: number } | null;

let cur: DiffCount = null;
const subs = new Set<() => void>();

export function setDiffCounter(next: DiffCount) {
  if (cur === next || (cur && next && cur.index === next.index && cur.total === next.total)) return;
  cur = next;
  subs.forEach((f) => f());
}

export const useDiffCounter = (): DiffCount => useSyncExternalStore(
  (cb) => { subs.add(cb); return () => { subs.delete(cb); }; },
  () => cur,
);
