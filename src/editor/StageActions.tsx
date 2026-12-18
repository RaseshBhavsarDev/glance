// 1.0 hunk & line staging: floating "Stage / Unstage" buttons over a diff tab.
// Rendered into the diff host (position: absolute) via a portal next to CodeMirror's own DOM.
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { createPortal } from 'react-dom';
import type { EditorView } from '@codemirror/view';
import { getChunks, getOriginalDoc } from '@codemirror/merge';
import { api, type DiffSides } from '../ipc';
import { useStore } from '../store';
import {
  applyPicks, eolOf, hasPicks, hunkFromChunk, pickFromSelection, pickHunks, selectedLines, type Picks,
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

type Hover = { top: number; idx: number };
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

const Plus = () => <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9" /></svg>;
const Minus = () => <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9" /></svg>;

export function StageActions({ host, views, ping, path, diff, staged }: Props) {
  const [hover, setHover] = useState<Hover | null>(null);
  const [sel, setSel] = useState<Sel | null>(null);
  const [busy, setBusy] = useState(false);
  const mouse = useRef<{ x: number; y: number } | null>(null);
  const verb = staged ? 'Unstage' : 'Stage';

  const compute = () => {
    const v = views(), h = host.current;
    const ctx = v && context(v);
    if (!v || !h || !ctx) { setHover(null); setSel(null); return; }
    const hr = h.getBoundingClientRect();
    const clampTop = (y: number) => Math.max(2, Math.min(y, hr.height - 26));

    let nextHover: Hover | null = null;
    const m = mouse.current;
    if (m) {
      const onA = !v.unified && !!v.a && m.x < v.a.dom.getBoundingClientRect().right;
      const view = onA ? v.a! : v.b;
      const pos = view.lineBlockAtHeight(m.y - view.documentTop).from;
      const idx = ctx.chunks.findIndex((c) => (onA
        ? pos >= c.fromA && pos < Math.max(c.toA, c.fromA + 1)
        : pos >= c.fromB && pos < Math.max(c.toB, c.fromB + 1)));
      if (idx >= 0) nextHover = { idx, top: clampTop(v.b.lineBlockAt(ctx.chunks[idx].fromB).top + v.b.documentTop - hr.top) };
    }
    setHover((p) => (p && nextHover && p.idx === nextHover.idx && p.top === nextHover.top ? p : nextHover));

    let nextSel: Sel | null = null;
    const sp = selectionPicks(v, ctx);
    if (sp) {
      const { view, picks } = sp;
      const main = view.state.selection.main;
      const blk = view.lineBlockAt(main.head);
      const y = (main.head >= main.anchor ? blk.bottom + 4 : blk.top - 28) + view.documentTop - hr.top;
      const fr = view.dom.getBoundingClientRect();
      nextSel = { top: clampTop(y), right: Math.max(16, hr.right - fr.right + 16), n: picks.a.size + picks.b.size };
    }
    setSel((p) => (p && nextSel && p.top === nextSel.top && p.right === nextSel.right && p.n === nextSel.n ? p : nextSel));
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
    if (!h) return;
    const move = (e: MouseEvent) => { mouse.current = { x: e.clientX, y: e.clientY }; schedule(); };
    const leave = () => { mouse.current = null; schedule(); };
    h.addEventListener('mousemove', move);
    h.addEventListener('mouseleave', leave);
    h.addEventListener('scroll', schedule, true);
    return () => {
      ping.current = () => {};
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      h.removeEventListener('mousemove', move);
      h.removeEventListener('mouseleave', leave);
      h.removeEventListener('scroll', schedule, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const apply = async (pick: (ctx: Ctx) => Picks | null) => {
    const v = views();
    const ctx = v && context(v);
    if (!ctx || busy) return;
    const mode = staged ? 'unstage' : 'stage';
    // Write back with the line endings of the side we start from (the editors use LF).
    const base = staged ? diff.modified : diff.original;
    const eol = base.kind === 'text' ? eolOf(base.content) : '\n';
    const picks = pick(ctx);
    if (!picks) return;
    const next = applyPicks(ctx.docA.toString(), ctx.docB.toString(), ctx.hunks, picks, mode, eol);
    setBusy(true);
    try {
      // Emptied side that does not exist: record the deletion / drop the new file from the index.
      if (next === '' && !staged && diff.modified.kind === 'missing') await api.stage([path]);
      else if (next === '' && staged && diff.original.kind === 'missing') await api.unstage([path]);
      else await api.setIndexContent(path, next);
    } catch { /* toasted */ }
    setBusy(false);
    const s = useStore.getState();
    await s.refreshStatus();
    s.reloadTabs([path], true);
  };

  const h = host.current;
  if (!h) return null;
  return createPortal(
    <>
      {hover && !sel && (
        <button
          className="stage-chip" style={{ top: hover.top, right: 16 }} disabled={busy}
          title={`${verb} this change`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => { const i = hover.idx; void apply((c) => pickHunks([c.hunks[i]])); }}
        >
          {staged ? <Minus /> : <Plus />}{verb} hunk
        </button>
      )}
      {sel && (
        <button
          className="stage-chip stage-chip-sel" style={{ top: sel.top, right: sel.right }} disabled={busy}
          title={`${verb} selected lines`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void apply((c) => selectionPicks(views()!, c)?.picks ?? null)}
        >
          {staged ? <Minus /> : <Plus />}{verb} {sel.n} line{sel.n === 1 ? '' : 's'}
        </button>
      )}
    </>,
    h,
  );
}
