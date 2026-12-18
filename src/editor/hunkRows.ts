// 1.0 diff hunk rows: a slim header above every changed block ("@@ lines 35–41 · +3 −1" with
// Stage / Unstage hunk) and per-line checkboxes in a gutter of changed lines. Ticked lines are
// staged with the header's "Stage N lines" button. Picking logic lives in lineStaging.ts; the
// write itself is done by the owner (DiffView) through `HunkCtl.act`.
import { RangeSet, RangeValue, StateEffect, StateField, Transaction, type EditorState, type Extension, type Text } from '@codemirror/state';
import { Decoration, EditorView, GutterMarker, WidgetType, gutter, type DecorationSet } from '@codemirror/view';
import { getChunks, getOriginalDoc, type Chunk } from '@codemirror/merge';
import { hunkFromChunk, pickFromSelection, pickHunks, type Hunk, type Picks } from './lineStaging';

export interface HunkCtl {
  /** Diff of the index against HEAD (buttons say Unstage). */
  staged: boolean;
  /** Same availability as before (canStage); false → labels only, no buttons or checkboxes. */
  enabled: boolean;
  unified: boolean;
  views: () => { a: EditorView | null; b: EditorView } | null;
  act: (idx: number, onlyTicked: boolean) => void;
}

export interface RowCtx { chunks: readonly Chunk[]; docA: Text; docB: Text; hunks: Hunk[] }

/** Chunks and both docs; `a` is null in the unified view. */
export function rowContext(a: EditorState | null, b: EditorState): RowCtx | null {
  const r = getChunks(b);
  const docA = a ? a.doc : safeOriginal(b);
  if (!r || !docA) return null;
  return { chunks: r.chunks, docA, docB: b.doc, hunks: r.chunks.map((c) => hunkFromChunk(c, docA, b.doc)) };
}
function safeOriginal(s: EditorState): Text | null { try { return getOriginalDoc(s); } catch { return null; } }

// ---- ticked lines (positions of line starts, mapped through edits) ----
class Tick extends RangeValue {}
const tick = new Tick();
const toggleTick = StateEffect.define<number>();
export const clearTicks = StateEffect.define<null>();
export const refreshRows = StateEffect.define<null>();

const ticksField = StateField.define<RangeSet<Tick>>({
  create: () => RangeSet.empty,
  update(set, tr) {
    // A live reload replaces the whole doc without history: drop the ticks.
    if (tr.docChanged) set = tr.annotation(Transaction.addToHistory) === false ? RangeSet.empty : set.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(clearTicks)) set = RangeSet.empty;
      else if (e.is(toggleTick)) {
        const pos = e.value;
        let had = false;
        set.between(pos, pos, (f) => { if (f === pos) had = true; });
        set = had ? set.update({ filter: (f) => f !== pos, filterFrom: pos, filterTo: pos }) : set.update({ add: [tick.range(pos)] });
      }
    }
    return set;
  },
});

/** 0-based line numbers ticked in a state. */
export function tickedLines(state: EditorState | null | undefined): Set<number> {
  const out = new Set<number>();
  const set = state?.field(ticksField, false);
  if (!state || !set) return out;
  for (const it = set.iter(); it.value; it.next()) if (it.from <= state.doc.length) out.add(state.doc.lineAt(it.from).number - 1);
  return out;
}

const inRange = (s: Set<number>, lo: number, hi: number) => new Set([...s].filter((i) => i >= lo && i < hi));

/** Picks for hunk `i`: the whole hunk, or only its ticked lines. Split view: exactly the ticked
 *  lines of each side. Unified view (no original-side boxes): the line-selection pairing rule. */
export function picksFor(ctx: RowCtx, i: number, ticksA: Set<number>, ticksB: Set<number>, onlyTicked: boolean, unified: boolean): Picks {
  const h = ctx.hunks[i];
  if (!onlyTicked) return pickHunks([h]);
  const b = inRange(ticksB, h.b0, h.b1);
  if (unified) return pickFromSelection([h], new Set(), b, ctx.docB.lines);
  return { a: inRange(ticksA, h.a0, h.a1), b };
}

// ---- header widget ----
interface HeadSpec { idx: number; lines: string; plus: number; minus: number; buttons: boolean; staged: boolean; n: number }

const svg = (d: string) => `<svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg>`;
const PLUS = 'M8 3.5v9M3.5 8h9', MINUS = 'M3.5 8h9';

class HeadWidget extends WidgetType {
  constructor(readonly spec: HeadSpec, readonly ctl: HunkCtl) { super(); }
  eq(o: HeadWidget) { return JSON.stringify(o.spec) === JSON.stringify(this.spec); }
  get estimatedHeight() { return 28; }
  ignoreEvent() { return true; }
  toDOM() {
    const s = this.spec;
    const el = document.createElement('div');
    el.className = 'hunk-row';
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', `Change ${s.idx + 1}`);
    const at = document.createElement('span');
    at.className = 'hunk-at';
    at.textContent = '@@';
    el.append(at);
    if (s.lines) {
      const l = document.createElement('span');
      l.className = 'hunk-lines';
      l.textContent = s.lines;
      el.append(l);
    }
    if (s.plus >= 0) {
      const c = document.createElement('span');
      c.className = 'hunk-counts';
      c.innerHTML = `<span class="hunk-add">+${s.plus}</span><span class="hunk-del">\u2212${s.minus}</span>`;
      el.append(c);
    }
    if (s.buttons) {
      const verb = s.staged ? 'Unstage' : 'Stage';
      const box = document.createElement('span');
      box.className = 'hunk-actions';
      const btn = (label: string, title: string, cls: string, only: boolean) => {
        const b = document.createElement('button');
        b.className = `hunk-btn ${cls}`;
        b.title = title;
        b.innerHTML = svg(s.staged ? MINUS : PLUS) + label;
        b.addEventListener('mousedown', (e) => e.preventDefault());
        b.addEventListener('click', () => this.ctl.act(s.idx, only));
        box.append(b);
      };
      if (s.n > 0) btn(`${verb} ${s.n} line${s.n === 1 ? '' : 's'}`, `${verb} the ticked lines`, 'hunk-btn-lines', true);
      btn(`${verb} hunk`, `${verb} this change`, '', false);
      el.append(box);
    }
    return el;
  }
}

// ---- checkboxes ----
class CheckMarker extends GutterMarker {
  constructor(readonly on: boolean) { super(); }
  eq(o: CheckMarker) { return o.on === this.on; }
  toDOM() {
    const el = document.createElement('span');
    el.className = `hunk-cbx${this.on ? ' on' : ''}`;
    el.setAttribute('role', 'checkbox');
    el.setAttribute('aria-checked', String(this.on));
    if (this.on) el.innerHTML = '<svg width="10" height="10" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.25 6.5 11l6-6.25"/></svg>';
    return el;
  }
}
const ON = new CheckMarker(true), OFF = new CheckMarker(false);
const spacer = new (class extends GutterMarker { toDOM() { const e = document.createElement('span'); e.className = 'hunk-cbx-sp'; return e; } })();

interface Rows { headers: DecorationSet; checks: RangeSet<GutterMarker> }

const lineSpan = (lo: number, hi: number) => (hi - lo <= 0 ? '' : hi - lo === 1 ? `line ${lo + 1}` : `lines ${lo + 1}\u2013${hi}`);

function build(state: EditorState, ctl: HunkCtl): Rows {
  const empty = { headers: Decoration.none, checks: RangeSet.empty };
  const r = getChunks(state);
  if (!r) return empty;
  const onA = r.side === 'a';
  const v = ctl.views();
  const stA = onA ? state : ctl.unified ? null : v?.a?.state ?? null;
  const stB = onA ? v?.b.state : state;
  if (!stB || (!ctl.unified && !stA)) return empty;
  const ctx = rowContext(stA, stB);
  if (!ctx || ctx.chunks.length !== r.chunks.length) return empty;
  const ticksOwn = tickedLines(state);
  const ticksA = onA ? ticksOwn : tickedLines(stA), ticksB = onA ? tickedLines(stB) : ticksOwn;
  const heads: ReturnType<Decoration['range']>[] = [];
  const checks: ReturnType<GutterMarker['range']>[] = [];
  const doc = state.doc;
  ctx.hunks.forEach((h, i) => {
    const c = ctx.chunks[i];
    const pos = Math.min(onA ? c.fromA : c.fromB, doc.length);
    const [lo, hi] = onA ? [h.a0, h.a1] : [h.b0, h.b1];
    const n = !onA && ctl.enabled ? (() => { const p = picksFor(ctx, i, ticksA, ticksB, true, ctl.unified); return p.a.size + p.b.size; })() : 0;
    const spec: HeadSpec = {
      idx: i, lines: lineSpan(lo, hi), plus: onA ? -1 : h.b1 - h.b0, minus: h.a1 - h.a0,
      buttons: !onA && ctl.enabled, staged: ctl.staged, n,
    };
    heads.push(Decoration.widget({ widget: new HeadWidget(spec, ctl), block: true, side: -2 }).range(pos));
    if (ctl.enabled) {
      for (let l = lo; l < hi && l < doc.lines; l++) checks.push((ticksOwn.has(l) ? ON : OFF).range(doc.line(l + 1).from));
    }
  });
  return { headers: Decoration.set(heads, true), checks: RangeSet.of(checks, true) };
}

/** Header rows + checkbox gutter for one side of a diff. */
export function hunkRows(ctl: HunkCtl): Extension {
  const rows = StateField.define<Rows>({
    create: (s) => build(s, ctl),
    update(val, tr) {
      const changed = tr.docChanged || tr.effects.some((e) => e.is(refreshRows) || e.is(toggleTick) || e.is(clearTicks))
        || getChunks(tr.state)?.chunks !== getChunks(tr.startState)?.chunks;
      return changed ? build(tr.state, ctl) : val;
    },
    provide: (f) => EditorView.decorations.from(f, (r) => r.headers),
  });
  return [
    ticksField,
    rows,
    gutter({
      class: 'cm-hunk-checks',
      markers: (v) => v.state.field(rows).checks,
      initialSpacer: () => spacer,
      domEventHandlers: {
        mousedown(view, line, e) {
          if (!(e.target as Element | null)?.closest?.('.hunk-cbx')) return false;
          e.preventDefault();
          view.dispatch({ effects: toggleTick.of(view.state.doc.lineAt(line.from).from) });
          // The other pane's header counts ticks on both sides.
          const v = ctl.views();
          const other = v && (view === v.b ? v.a : v.b);
          other?.dispatch({ effects: refreshRows.of(null) });
          return true;
        },
      },
    }),
  ];
}

/** Rebuild header rows on every pane (availability changed, views attached). */
export function refreshAllRows(v: { a: EditorView | null; b: EditorView } | null) {
  v?.a?.dispatch({ effects: refreshRows.of(null) });
  v?.b.dispatch({ effects: refreshRows.of(null) });
}
