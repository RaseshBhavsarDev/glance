// Change river: a strip on the right edge of a code view with a mark for every changed
// place (added, changed, removed, merge conflict) and a box for the visible part. Click a
// mark to jump there, click or drag elsewhere to scroll. In the file view it also draws thin
// bars beside the line numbers, compared with the last commit.
import { StateEffect, StateField, RangeSet, type Extension, type Text } from '@codemirror/state';
import { EditorView, GutterMarker, ViewPlugin, gutter, type PluginValue, type ViewUpdate } from '@codemirror/view';
import { Chunk } from '@codemirror/merge';
import { blocksOf } from './mergeConflicts';
import { flash } from './goToDefinition';

export type MarkKind = 'add' | 'mod' | 'del' | 'conf';

/** One changed place, in the view's own document. */
export interface RiverMark {
  kind: MarkKind;
  from: number;      // start of the first line
  lineA: number;     // first line (1-based)
  lineB: number;     // last line
  added: number;
  removed: number;
}

/** Computes the marks for a view (called after edits, debounced). */
export type RiverSource = (view: EditorView) => RiverMark[];

/** Where the strip goes. By default: on the view itself, next to its own scroller. */
export interface RiverMount { host: HTMLElement; scroller: HTMLElement }

const MIN_H = 3;
const HIT = 4;
const DEBOUNCE = 150;

export const setRiverMarks = StateEffect.define<RiverMark[]>();
const marksField = StateField.define<RiverMark[]>({
  create: () => [],
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setRiverMarks)) v = e.value;
    return v;
  },
});

/** Marks from @codemirror/merge chunks, on the B (new) side. */
export function marksFromChunks(chunks: readonly Chunk[], a: Text, b: Text): RiverMark[] {
  const out: RiverMark[] = [];
  for (const c of chunks) {
    const removed = c.toA > c.fromA
      ? a.lineAt(Math.min(c.toA - 1, a.length)).number - a.lineAt(c.fromA).number + 1 : 0;
    const first = b.lineAt(Math.min(c.fromB, b.length));
    if (c.toB <= c.fromB) {
      out.push({ kind: 'del', from: first.from, lineA: first.number, lineB: first.number, added: 0, removed });
      continue;
    }
    const last = b.lineAt(Math.min(c.toB - 1, b.length)).number;
    const added = last - first.number + 1;
    out.push({ kind: removed ? 'mod' : 'add', from: first.from, lineA: first.number, lineB: last, added, removed });
  }
  return out;
}

/** Marks for unresolved merge-conflict blocks in a file view. */
function conflictMarks(view: EditorView): RiverMark[] {
  const doc = view.state.doc;
  return blocksOf(view).map((bl) => {
    const s = Math.min(bl.start, doc.lines), e = Math.min(bl.end, doc.lines);
    return { kind: 'conf' as const, from: doc.line(s).from, lineA: s, lineB: e, added: 0, removed: 0 };
  });
}

function label(m: RiverMark): string {
  const where = m.lineA === m.lineB ? `line ${m.lineA}` : `lines ${m.lineA}–${m.lineB}`;
  if (m.kind === 'conf') return `Merge conflict · ${where}`;
  if (m.kind === 'del') return `−${m.removed} removed · after line ${Math.max(1, m.lineA - 1)}`;
  return `${m.added ? `+${m.added}` : ''}${m.added && m.removed ? ' ' : ''}${m.removed ? `−${m.removed}` : ''} · ${where}`;
}

const same = (x: RiverMark[], y: RiverMark[]) =>
  x.length === y.length && x.every((m, i) => m.kind === y[i].kind && m.from === y[i].from && m.lineB === y[i].lineB && m.removed === y[i].removed);

/** Jump to a mark: select its first line's start, put it in the middle, flash it. */
function jump(view: EditorView, m: RiverMark) {
  const at = Math.min(m.from, view.state.doc.length);
  view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) });
  flash(view, view.state.doc.lineAt(at).from);
  view.focus();
}

class RiverPlugin implements PluginValue {
  private el: HTMLDivElement;
  private box: HTMLDivElement;
  private mount: RiverMount | null = null;
  private timer = 0;
  private placed: { m: RiverMark; top: number; h: number }[] = [];
  private onScroll = () => this.placeBox();
  private onResize = () => this.layout();
  private ro: ResizeObserver | null = null;

  constructor(readonly view: EditorView, private source: RiverSource, private getMount?: () => RiverMount | null) {
    this.el = document.createElement('div');
    this.el.className = 'cm-river';
    this.el.setAttribute('aria-hidden', 'true');
    this.box = document.createElement('div');
    this.box.className = 'cm-river-view';
    this.el.appendChild(this.box);
    this.el.addEventListener('mousedown', this.onDown);
    this.el.addEventListener('mousemove', this.onHover);
    this.schedule(0);
  }

  private attach(): RiverMount | null {
    if (this.mount) return this.mount;
    const m = this.getMount ? this.getMount() : { host: this.view.dom, scroller: this.view.scrollDOM };
    if (!m) return null;
    this.mount = m;
    m.host.appendChild(this.el);
    m.scroller.addEventListener('scroll', this.onScroll, { passive: true });
    this.ro = new ResizeObserver(this.onResize);
    this.ro.observe(m.scroller);
    return m;
  }

  update(u: ViewUpdate) {
    if (u.docChanged || u.transactions.some((t) => t.effects.length && !t.effects.every((e) => e.is(setRiverMarks)))) {
      this.schedule(DEBOUNCE);
    }
    if (u.transactions.some((t) => t.effects.some((e) => e.is(setRiverMarks))) || u.geometryChanged || u.heightChanged) {
      this.layout();
    }
  }

  private schedule(ms: number) {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      let next: RiverMark[] = [];
      try { next = this.source(this.view); } catch { next = []; }
      if (!same(next, this.view.state.field(marksField))) {
        this.view.dispatch({ effects: setRiverMarks.of(next) });
      } else {
        this.layout();
      }
    }, ms);
  }

  layout() {
    this.view.requestMeasure({
      key: this,
      read: (view) => {
        const mt = this.attach();
        if (!mt) return null;
        const marks = view.state.field(marksField);
        const sc = mt.scroller;
        const total = Math.max(1, sc.scrollHeight);
        const H = sc.clientHeight;
        // Offset of the view's document top inside the scroller's content.
        const offset = view.documentTop - sc.getBoundingClientRect().top + sc.scrollTop;
        const placed = marks.map((m) => {
          const top = view.lineBlockAt(m.from).top;
          const end = m.kind === 'del' ? top
            : view.lineBlockAt(view.state.doc.line(Math.min(m.lineB, view.state.doc.lines)).from).bottom;
          const y = ((offset + top) / total) * H;
          const h = m.kind === 'del' ? 0 : Math.max(MIN_H, ((end - top) / total) * H);
          return { m, top: y, h };
        });
        return { placed, show: marks.length > 0 };
      },
      write: (r) => {
        if (!r || !this.mount) return;
        this.placed = r.placed;
        const { host, scroller } = this.mount;
        host.classList.toggle('cm-river-host', r.show);
        scroller.classList.toggle('cm-river-scroller', r.show);
        this.el.style.display = r.show ? '' : 'none';
        for (const n of Array.from(this.el.querySelectorAll('.cm-river-mark'))) n.remove();
        // Merge marks that would overlap (closer than 1 px), keeping the first one's colour.
        let lastEnd = -10;
        let lastNode: HTMLDivElement | null = null;
        for (let i = 0; i < r.placed.length; i++) {
          const p = r.placed[i];
          if (lastNode && p.m.kind !== 'del' && p.top <= lastEnd + 1 && !lastNode.classList.contains('del')) {
            const top = parseFloat(lastNode.style.top);
            lastEnd = Math.max(lastEnd, p.top + p.h);
            lastNode.style.height = `${lastEnd - top}px`;
            lastNode.title += `\n${label(p.m)}`;
            continue;
          }
          const d = document.createElement('div');
          d.className = `cm-river-mark ${p.m.kind}`;
          d.style.top = `${p.top}px`;
          if (p.m.kind !== 'del') d.style.height = `${p.h}px`;
          d.title = label(p.m);
          d.dataset.i = String(i);
          this.el.appendChild(d);
          lastNode = d;
          lastEnd = p.top + p.h;
        }
        this.placeBox();
      },
    });
  }

  private placeBox() {
    const sc = this.mount?.scroller;
    if (!sc) return;
    const total = Math.max(1, sc.scrollHeight), H = sc.clientHeight;
    this.box.style.top = `${(sc.scrollTop / total) * H}px`;
    this.box.style.height = `${Math.max(8, (H / total) * H)}px`;
  }

  /** The mark under (or within a few pixels of) y, if any. */
  private hit(y: number): RiverMark | null {
    let best: RiverMark | null = null, dist = HIT + 1;
    for (const p of this.placed) {
      const d = y < p.top ? p.top - y : y > p.top + Math.max(p.h, 2) ? y - p.top - Math.max(p.h, 2) : 0;
      if (d < dist) { dist = d; best = p.m; }
    }
    return best;
  }

  private onHover = (e: MouseEvent) => {
    const y = e.clientY - this.el.getBoundingClientRect().top;
    const m = this.hit(y);
    this.el.title = m ? label(m) : '';
    this.el.classList.toggle('on-mark', !!m);
  };

  private onDown = (e: MouseEvent) => {
    if (e.button !== 0 || !this.mount) return;
    e.preventDefault();
    const rect = this.el.getBoundingClientRect();
    const m = this.hit(e.clientY - rect.top);
    if (m) { jump(this.view, m); return; }
    const sc = this.mount.scroller;
    const scrollTo = (clientY: number) => {
      const frac = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
      sc.scrollTop = frac * sc.scrollHeight - sc.clientHeight / 2;
    };
    scrollTo(e.clientY);
    const move = (ev: MouseEvent) => scrollTo(ev.clientY);
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  destroy() {
    clearTimeout(this.timer);
    this.ro?.disconnect();
    if (this.mount) {
      this.mount.scroller.removeEventListener('scroll', this.onScroll);
      this.mount.host.classList.remove('cm-river-host');
      this.mount.scroller.classList.remove('cm-river-scroller');
    }
    this.el.remove();
  }
}

// ---- Line-number bars (file view) ----
class BarMarker extends GutterMarker {
  constructor(readonly kind: MarkKind) { super(); }
  eq(o: BarMarker) { return o.kind === this.kind; }
  toDOM() {
    const d = document.createElement('div');
    d.className = `cm-river-bar ${this.kind}`;
    return d;
  }
}
const BARS: Record<MarkKind, BarMarker> = {
  add: new BarMarker('add'), mod: new BarMarker('mod'), del: new BarMarker('del'), conf: new BarMarker('conf'),
};

const barGutter = gutter({
  class: 'cm-river-gutter',
  markers(view) {
    const doc = view.state.doc;
    const ranges = [];
    for (const m of view.state.field(marksField)) {
      if (m.kind === 'conf') continue;
      const last = Math.min(m.lineB, doc.lines);
      for (let n = Math.min(m.lineA, doc.lines); n <= last; n++) ranges.push(BARS[m.kind].range(doc.line(n).from));
    }
    ranges.sort((x, y) => x.from - y.from);
    return RangeSet.of(ranges, true);
  },
  lineMarkerChange: (u) => u.transactions.some((t) => t.effects.some((e) => e.is(setRiverMarks))),
});

/** The river for any view. `mount` places it elsewhere (the split diff scrolls an outer element). */
export function changeRiver(source: RiverSource, opts: { bars?: boolean; mount?: () => RiverMount | null } = {}): Extension {
  return [
    marksField,
    ViewPlugin.define((view) => new RiverPlugin(view, source, opts.mount)),
    opts.bars ? barGutter : [],
  ];
}

// ---- File view: compare with the last commit ----
export const setRiverBase = StateEffect.define<Text | null>();
const baseField = StateField.define<Text | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setRiverBase)) v = e.value;
    return v;
  },
});

const fileSource: RiverSource = (view) => {
  const conf = conflictMarks(view);
  if (conf.length) return conf;
  const base = view.state.field(baseField);
  if (!base) return [];
  const chunks = Chunk.build(base, view.state.doc, { scanLimit: 500, timeout: 300 });
  return marksFromChunks(chunks, base, view.state.doc);
};

/** File view river: give it the last commit's text with `setRiverBase` (null = no river). */
export function fileRiver(): Extension {
  return [baseField, changeRiver(fileSource, { bars: true })];
}
