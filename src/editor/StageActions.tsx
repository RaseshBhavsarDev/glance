// 1.0 line staging from a text selection: one floating "Stage N lines" button over a diff tab.
// Whole hunks and ticked lines are staged from the hunk header rows (hunkRows.ts).
// Rendered into the diff host (position: absolute) via a portal next to CodeMirror's own DOM.
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { createPortal } from 'react-dom';
import type { EditorView } from '@codemirror/view';
import { getChunks, getOriginalDoc } from '@codemirror/merge';
import { api, type DiffSides } from '../ipc';
import { useStore } from '../store';
import {
  applyPicks, eolOf, hasPicks, hunkFromChunk, pickFromSelection, selectedLines, type Hunk, type Picks,
} from './lineStaging';

export interface StageViews { a: EditorView | null; b: EditorView; unified: boolean }

interface Props {
  host: MutableRefObject<HTMLDivElement | null>;
  views: () => StageViews | null;
  /** The editors call this on every update (selection, scroll, re-diff). */
  ping: MutableRefObject<() => void>;
  path: string;
  diff: DiffSides;
  staged: boolean;
}

type Sel = { top: number; right: number; n: number };
type Ctx = NonNullable<ReturnType<typeof context>>;

function context(v: StageViews) {
  const r = getChunks(v.b.state);
  if (!r) return null;
  const docA = v.unified ? getOriginalDoc(v.b.state) : v.a!.state.doc, docB = v.b.state.doc;
  return { chunks: r.chunks, docA, docB, hunks: r.chunks.map((c) => hunkFromChunk(c, docA, docB)) };
}

/** Changes picked by the selection in the focused pane (see lineStaging.ts for the rule). */
function selectionPicks(v: StageViews, ctx: Ctx): { view: EditorView; picks: Picks } | null {
  const view = v.b.hasFocus ? v.b : v.a?.hasFocus ? v.a : null;
  if (!view) return null;
  const lines = selectedLines(view.state.selection.ranges, view.state.doc);
  if (!lines.size) return null;
  const onA = view !== v.b;
  const picks = pickFromSelection(ctx.hunks, onA ? lines : new Set(), onA ? new Set() : lines, ctx.docB.lines);
  return hasPicks(picks) ? { view, picks } : null;
}

/** Write the new index text for `picks` (stage on an unstaged diff, unstage on a staged one). */
export async function writeIndex(
  ctx: { docA: { toString(): string }; docB: { toString(): string }; hunks: Hunk[] },
  picks: Picks, path: string, diff: DiffSides, staged: boolean,
) {
  const mode = staged ? 'unstage' : 'stage';
  // Write back with the line endings of the side we start from (the editors use LF).
  const base = staged ? diff.modified : diff.original;
  const eol = base.kind === 'text' ? eolOf(base.content) : '\n';
  const next = applyPicks(ctx.docA.toString(), ctx.docB.toString(), ctx.hunks, picks, mode, eol);
  try {
    // Emptied side that does not exist: record the deletion / drop the new file from the index.
    if (next === '' && !staged && diff.modified.kind === 'missing') await api.stage([path]);
    else if (next === '' && staged && diff.original.kind === 'missing') await api.unstage([path]);
    else await api.setIndexContent(path, next);
  } catch { /* toasted */ }
  const s = useStore.getState();
  await s.refreshStatus();
  s.reloadTabs([path], true);
}

const Plus = () => <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9" /></svg>;
const Minus = () => <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9" /></svg>;

export function StageActions({ host, views, ping, path, diff, staged }: Props) {
  const [sel, setSel] = useState<Sel | null>(null);
  const [busy, setBusy] = useState(false);
  const verb = staged ? 'Unstage' : 'Stage';

  const compute = () => {
    const v = views(), h = host.current;
    const ctx = v && context(v);
    const sp = v && ctx ? selectionPicks(v, ctx) : null;
    if (!h || !sp) { setSel(null); return; }
    const hr = h.getBoundingClientRect();
    const { view, picks } = sp;
    const main = view.state.selection.main;
    const blk = view.lineBlockAt(main.head);
    const y = (main.head >= main.anchor ? blk.bottom + 4 : blk.top - 28) + view.documentTop - hr.top;
    const fr = view.dom.getBoundingClientRect();
    const next = { top: Math.max(2, Math.min(y, hr.height - 26)), right: Math.max(16, hr.right - fr.right + 16), n: picks.a.size + picks.b.size };
    setSel((p) => (p && p.top === next.top && p.right === next.right && p.n === next.n ? p : next));
  };

  // Throttle to one compute per frame.
  const frame = useRef(0);
  const schedule = () => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => { frame.current = 0; compute(); });
  };

  useEffect(() => {
    ping.current = schedule;
    const h = host.current;
    h?.addEventListener('scroll', schedule, true);
    return () => {
      ping.current = () => {};
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      h?.removeEventListener('scroll', schedule, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const apply = async () => {
    const v = views();
    const ctx = v && context(v);
    const picks = v && ctx ? selectionPicks(v, ctx)?.picks : null;
    if (!ctx || !picks || busy) return;
    setBusy(true);
    await writeIndex(ctx, picks, path, diff, staged);
    setBusy(false);
  };

  const h = host.current;
  if (!h || !sel) return null;
  return createPortal(
    <button
      className="stage-chip stage-chip-sel" style={{ top: sel.top, right: sel.right }} disabled={busy}
      title={`${verb} selected lines`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => void apply()}
    >
      {staged ? <Minus /> : <Plus />}{verb} {sel.n} line{sel.n === 1 ? '' : 's'}
    </button>,
    h,
  );
}
