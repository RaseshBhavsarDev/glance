// M18 Merge conflicts: like VS Code's inline conflict actions. Conflict blocks in a file
// (<<<<<<< / ||||||| / ======= / >>>>>>>) are tinted, current (teal) and incoming (blue), with a row
// above each: Accept Current Change | Accept Incoming Change | Accept Both Changes | Compare Changes.
// Accepting replaces the block in the editor buffer as one undoable edit (saved like any M10 edit).
// Blocks are re-parsed when the text changes, so hand edits work too.
import { StateEffect, StateField, type Extension, type Range, type Text, type Transaction } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet } from '@codemirror/view';
import { useStore } from '../store';
import { viewPaths } from './buffers';

/** Line numbers (1-based) of one conflict block. `base` = diff3 `|||||||` line, if any. */
export interface Block { start: number; base: number | null; sep: number; end: number; curLabel: string; incLabel: string }
export type Side = 'current' | 'incoming' | 'both';

const MARK_LINE = /^(<<<<<<<|\|{7}|=======|>>>>>>>)/m;

export function parseBlocks(doc: Text): Block[] {
  const out: Block[] = [];
  let start = 0, base: number | null = null, sep = 0, curLabel = '';
  let n = 0;
  for (const it = doc.iterLines(); !it.next().done;) {
    n++;
    const t = it.value;
    if (t.charCodeAt(0) !== 60 && t.charCodeAt(0) !== 124 && t.charCodeAt(0) !== 61 && t.charCodeAt(0) !== 62) continue; // < | = >
    if (t.startsWith('<<<<<<<')) { start = n; base = null; sep = 0; curLabel = t.slice(7).trim(); }
    else if (!start) continue;
    else if (!sep && t.startsWith('|||||||')) base = n;
    else if (!sep && /^=======\s*$/.test(t)) sep = n;
    else if (sep && t.startsWith('>>>>>>>')) {
      out.push({ start, base, sep, end: n, curLabel, incLabel: t.slice(7).trim() });
      start = 0;
    }
  }
  return out;
}

/** Does any text inserted by `tr` contain a marker line? (Cheap check before re-parsing.) */
function touchesMarkers(tr: Transaction): boolean {
  let hit = false;
  tr.changes.iterChanges((_fa, _ta, _fb, _tb, ins) => {
    if (!hit && ins.length && MARK_LINE.test(ins.toString())) hit = true;
  });
  return hit;
}

const lines = (doc: Text, from: number, to: number) => {
  const out: string[] = [];
  for (let i = from; i <= to; i++) out.push(doc.line(i).text);
  return out;
};
export const currentLines = (doc: Text, b: Block) => lines(doc, b.start + 1, (b.base ?? b.sep) - 1);
export const incomingLines = (doc: Text, b: Block) => lines(doc, b.sep + 1, b.end - 1);

/** The change that resolves `b` with `side`. */
function resolution(doc: Text, b: Block, side: Side) {
  const keep = side === 'current' ? currentLines(doc, b)
    : side === 'incoming' ? incomingLines(doc, b)
      : [...currentLines(doc, b), ...incomingLines(doc, b)];
  let from = doc.line(b.start).from;
  let to = doc.line(b.end).to;
  if (!keep.length) {
    // Nothing kept: remove the block's lines entirely, newline included.
    if (b.end < doc.lines) to = doc.line(b.end + 1).from;
    else if (b.start > 1) from = doc.line(b.start - 1).to;
  }
  return { from, to, insert: keep.join('\n') };
}

// ---- State ----
interface MC { blocks: Block[]; compare: Set<number> } // compare: indexes with Compare open
const toggleCompare = StateEffect.define<number>();

const mcField = StateField.define<MC>({
  create: (state) => ({ blocks: parseBlocks(state.doc), compare: new Set() }),
  update(v, tr) {
    let next = v;
    if (tr.docChanged) {
      next = !v.blocks.length && !touchesMarkers(tr) ? v : { blocks: parseBlocks(tr.state.doc), compare: new Set() };
    }
    for (const e of tr.effects) {
      if (e.is(toggleCompare)) {
        const c = new Set(next.compare);
        if (c.has(e.value)) c.delete(e.value); else c.add(e.value);
        next = { ...next, compare: c };
      }
    }
    return next;
  },
});

const built = new WeakMap<MC, DecorationSet>();

// ---- Widgets ----
function act(view: EditorView, idx: number, side: Side | 'compare') {
  const v = view.state.field(mcField, false);
  const b = v?.blocks[idx];
  if (!b) return;
  if (side === 'compare') { view.dispatch({ effects: toggleCompare.of(idx) }); return; }
  if (view.state.readOnly) {
    useStore.getState().toast('Read-Only Mode is on. Turn it off (View › Read-Only Mode) to resolve conflicts.', 'info');
    return;
  }
  view.dispatch({ changes: resolution(view.state.doc, b, side), userEvent: 'input.merge' });
}

class LensWidget extends WidgetType {
  constructor(readonly idx: number, readonly open: boolean) { super(); }
  eq(o: LensWidget) { return o.idx === this.idx && o.open === this.open; }
  toDOM(view: EditorView) {
    const row = document.createElement('div');
    row.className = 'cm-mc-lens';
    const items: [string, Side | 'compare'][] = [
      ['Accept Current Change', 'current'], ['Accept Incoming Change', 'incoming'],
      ['Accept Both Changes', 'both'], [this.open ? 'Hide Comparison' : 'Compare Changes', 'compare'],
    ];
    items.forEach(([label, side], i) => {
      if (i) { const s = document.createElement('span'); s.className = 'cm-mc-sep'; s.textContent = '|'; row.append(s); }
      const a = document.createElement('button');
      a.type = 'button';
      a.className = 'cm-mc-act';
      a.textContent = label;
      a.addEventListener('mousedown', (e) => e.preventDefault());
      a.addEventListener('click', (e) => { e.preventDefault(); act(view, this.idx, side); });
      row.append(a);
    });
    return row;
  }
  ignoreEvent() { return true; }
}

class LabelWidget extends WidgetType {
  constructor(readonly text: string) { super(); }
  eq(o: LabelWidget) { return o.text === this.text; }
  toDOM() { const s = document.createElement('span'); s.className = 'cm-mc-label'; s.textContent = this.text; return s; }
}

class CompareWidget extends WidgetType {
  constructor(readonly cur: string, readonly inc: string, readonly curLabel: string, readonly incLabel: string) { super(); }
  eq(o: CompareWidget) { return o.cur === this.cur && o.inc === this.inc && o.curLabel === this.curLabel && o.incLabel === this.incLabel; }
  toDOM() {
    const box = document.createElement('div');
    box.className = 'cm-mc-compare';
    for (const [cls, title, text] of [['cur', `Current · ${this.curLabel || 'HEAD'}`, this.cur], ['inc', `Incoming · ${this.incLabel || 'incoming'}`, this.inc]]) {
      const pane = document.createElement('div');
      pane.className = `cm-mc-pane ${cls}`;
      const h = document.createElement('div');
      h.className = 'cm-mc-pane-title';
      h.textContent = title;
      const pre = document.createElement('pre');
      pre.textContent = text || '(empty)';
      pane.append(h, pre);
      box.append(pane);
    }
    return box;
  }
}

const line = (cls: string) => Decoration.line({ class: cls });
const L = {
  curHead: line('cm-mc-line cm-mc-cur-head'), cur: line('cm-mc-line cm-mc-cur'),
  baseHead: line('cm-mc-line cm-mc-base-head'), base: line('cm-mc-line cm-mc-base'),
  sep: line('cm-mc-line cm-mc-sepline'), inc: line('cm-mc-line cm-mc-inc'), incHead: line('cm-mc-line cm-mc-inc-head'),
};

function buildDecos(doc: Text, v: MC): DecorationSet {
  const r: Range<Decoration>[] = [];
  v.blocks.forEach((b, idx) => {
    const open = v.compare.has(idx);
    r.push(Decoration.widget({ widget: new LensWidget(idx, open), block: true, side: -1 }).range(doc.line(b.start).from));
    for (let n = b.start; n <= b.end; n++) {
      const deco = n === b.start ? L.curHead : n === b.end ? L.incHead : n === b.sep ? L.sep
        : b.base != null && n === b.base ? L.baseHead : b.base != null && n > b.base && n < b.sep ? L.base
          : n < b.sep ? L.cur : L.inc;
      r.push(deco.range(doc.line(n).from));
    }
    r.push(Decoration.widget({ widget: new LabelWidget('(Current Change)'), side: 1 }).range(doc.line(b.start).to));
    r.push(Decoration.widget({ widget: new LabelWidget('(Incoming Change)'), side: 1 }).range(doc.line(b.end).to));
    if (open) {
      r.push(Decoration.widget({
        widget: new CompareWidget(currentLines(doc, b).join('\n'), incomingLines(doc, b).join('\n'), b.curLabel, b.incLabel),
        block: true, side: 1,
      }).range(doc.line(b.end).to));
    }
  });
  return Decoration.set(r, true);
}

// ---- Public helpers (file header bar) ----
export function blocksOf(view: EditorView): Block[] {
  return view.state.field(mcField, false)?.blocks ?? [];
}

/** Resolve every block of the file with one side (one undoable edit). */
export function acceptAll(view: EditorView, side: 'current' | 'incoming') {
  const bs = blocksOf(view);
  if (!bs.length) return;
  if (view.state.readOnly) {
    useStore.getState().toast('Read-Only Mode is on. Turn it off (View › Read-Only Mode) to resolve conflicts.', 'info');
    return;
  }
  view.dispatch({ changes: bs.map((b) => resolution(view.state.doc, b, side)), userEvent: 'input.merge' });
  view.focus(); // so ⌘Z undoes it right away
}

/** Move to the next (1) / previous (-1) conflict after the cursor, wrapping around. */
export function gotoConflict(view: EditorView, dir: 1 | -1) {
  const bs = blocksOf(view);
  if (!bs.length) return;
  const cur = view.state.doc.lineAt(view.state.selection.main.head).number;
  const b = dir > 0 ? bs.find((x) => x.start > cur) ?? bs[0]
    : [...bs].reverse().find((x) => x.end < cur) ?? bs[bs.length - 1];
  const pos = view.state.doc.line(b.start).from;
  view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
  view.focus();
}

/** Does this text contain at least one complete conflict block? */
export function hasMarkers(text: string): boolean {
  return /^<<<<<<<[^\n]*\n[\s\S]*?^=======\s*$[\s\S]*?^>>>>>>>/m.test(text);
}

// Reports the block count per path to the store (merge bar under the file header).
const reporter = ViewPlugin.define((view) => {
  let last = -1;
  const report = () => {
    const path = viewPaths.get(view);
    const n = blocksOf(view).length;
    if (path && n !== last) { last = n; useStore.getState().setMergeCount(path, n); }
  };
  requestAnimationFrame(report);
  return {
    update(u) { if (u.docChanged || u.transactions.some((t) => t.effects.length)) report(); },
  };
});

/** The extension: always on for file views (does nothing in files without markers). */
export function mergeConflicts(): Extension {
  return [
    mcField,
    EditorView.decorations.compute([mcField], (state) => {
      const v = state.field(mcField);
      if (!v.blocks.length) return Decoration.none;
      let d = built.get(v);
      if (!d) { d = buildDecos(state.doc, v); built.set(v, d); }
      return d;
    }),
    reporter,
  ];
}
