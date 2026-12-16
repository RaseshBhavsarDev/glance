// M20 Go to Definition. Hold ⌘ over a name → it underlines like a link; ⌘-click (or F12 /
// Go › Go to Definition) jumps to where it is defined. Search-based, no language server:
// Rust (`find_definitions`) greps the repo for lines that define the name and ranks them; this
// file adds the editor side and follows the current file's imports so the right file wins.
import { RangeSetBuilder, StateEffect, StateField, type Extension, type Text } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet } from '@codemirror/view';
import { create } from 'zustand';
import { api, type DefHit } from '../ipc';
import { useStore } from '../store';
import { activeEditor } from './buffers';
import { pushSpot, type NavSpot } from '../nav';

const WORD = /[\p{L}\p{N}_$]/u;

/** The identifier at `pos` (or touching it), if any. */
export function wordAt(doc: Text, pos: number): { from: number; to: number; name: string } | null {
  const line = doc.lineAt(pos);
  const t = line.text;
  let s = pos - line.from, e = s;
  while (s > 0 && WORD.test(t[s - 1])) s--;
  while (e < t.length && WORD.test(t[e])) e++;
  if (s === e) return null;
  const name = t.slice(s, e);
  if (/^\d/.test(name)) return null;
  return { from: line.from + s, to: line.from + e, name };
}

// ---------- the file each view shows ----------
const viewFile = new WeakMap<EditorView, string>();

// ---------- ⌘-hover underline ----------
const setLink = StateEffect.define<{ from: number; to: number } | null>();
const linkMark = Decoration.mark({ class: 'cm-def-link' });
const linkField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setLink)) deco = e.value ? Decoration.set([linkMark.range(e.value.from, e.value.to)]) : Decoration.none;
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ---------- landing flash ----------
export const flashLine = StateEffect.define<number | null>(); // line start, or null to clear
const flashDeco = Decoration.line({ class: 'cm-def-flash' });
const flashField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(flashLine)) {
        if (e.value == null) deco = Decoration.none;
        else { const b = new RangeSetBuilder<Decoration>(); b.add(e.value, e.value, flashDeco); deco = b.finish(); }
      }
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** Highlight a line for ~1.5 s (CSS fades it out). */
export function flash(view: EditorView, lineFrom: number) {
  view.dispatch({ effects: flashLine.of(lineFrom) });
  setTimeout(() => { try { view.dispatch({ effects: flashLine.of(null) }); } catch { /* view gone */ } }, 1600);
}

const hover = ViewPlugin.fromClass(
  class {
    meta = false;
    x = -1; y = -1;
    cur: { from: number; to: number } | null = null;
    constructor(readonly view: EditorView) {
      this.onKey = this.onKey.bind(this);
      this.onBlur = this.onBlur.bind(this);
      window.addEventListener('keydown', this.onKey, true);
      window.addEventListener('keyup', this.onKey, true);
      window.addEventListener('blur', this.onBlur);
    }
    set(r: { from: number; to: number } | null) {
      if (r === this.cur || (r && this.cur && r.from === this.cur.from && r.to === this.cur.to)) return;
      this.cur = r;
      this.view.dom.classList.toggle('cm-def-linking', !!r);
      this.view.dispatch({ effects: setLink.of(r) });
    }
    refresh() {
      if (!this.meta || this.x < 0) { this.set(null); return; }
      const pos = this.view.posAtCoords({ x: this.x, y: this.y }, false);
      const w = pos == null ? null : wordAt(this.view.state.doc, pos);
      // Only when the pointer is actually over the word (not past the end of the line).
      if (w) {
        const a = this.view.coordsAtPos(w.from), b = this.view.coordsAtPos(w.to, -1);
        if (!a || !b || this.x < a.left - 1 || this.x > b.right + 1 || this.y < a.top || this.y > a.bottom) { this.set(null); return; }
      }
      this.set(w ? { from: w.from, to: w.to } : null);
    }
    onKey(e: KeyboardEvent) {
      const m = e.metaKey && !e.shiftKey && !e.ctrlKey;
      if (m !== this.meta) { this.meta = m; this.refresh(); }
    }
    onBlur() { this.meta = false; this.set(null); }
    destroy() {
      window.removeEventListener('keydown', this.onKey, true);
      window.removeEventListener('keyup', this.onKey, true);
      window.removeEventListener('blur', this.onBlur);
    }
  },
  {
    eventHandlers: {
      mousemove(e) { this.x = e.clientX; this.y = e.clientY; this.meta = e.metaKey && !e.shiftKey && !e.ctrlKey; this.refresh(); },
      mouseleave() { this.x = -1; this.set(null); },
    },
  },
);

const clickToJump = EditorView.domEventHandlers({
  mousedown(e, view) {
    if (e.button !== 0 || !e.metaKey || e.shiftKey || e.ctrlKey) return false;
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
    const w = pos == null ? null : wordAt(view.state.doc, pos);
    if (!w) return false;
    e.preventDefault();
    view.dispatch({ selection: { anchor: pos! } });
    void goToDefinitionAt(view, w);
    return true;
  },
});

/** CodeMirror extension for one view showing `path` (repo-relative). */
export function goToDefinition(path: string): Extension {
  return [
    linkField,
    flashField,
    hover,
    clickToJump,
    ViewPlugin.define((view) => { viewFile.set(view, path); return {}; }),
  ];
}

// ---------- imports of the current file ----------
const EXT = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.d.ts', '.vue', '.svelte',
  '/index.ts', '/index.tsx', '/index.js', '/index.jsx', '/index.mjs'];

function normalize(p: string): string | null {
  const out: string[] = [];
  for (const part of p.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') { if (!out.length) return null; out.pop(); } else out.push(part);
  }
  return out.join('/');
}
const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

function resolveJs(from: string, spec: string, files: Set<string>): string | null {
  let base: string | null;
  if (spec.startsWith('.')) base = normalize(`${dirOf(from)}/${spec}`);
  else if (spec.startsWith('@/') || spec.startsWith('~/')) base = normalize(`src/${spec.slice(2)}`);
  else if (spec.startsWith('src/')) base = normalize(spec);
  else return null; // a package: not in the repo
  if (base == null) return null;
  for (const e of EXT) if (files.has(base + e)) return base + e;
  return null;
}

function resolvePy(from: string, mod: string, files: Set<string>): string | null {
  let base: string | null;
  const dots = mod.match(/^\.+/)?.[0].length ?? 0;
  const rest = mod.slice(dots).replace(/\./g, '/');
  if (dots) {
    let d = dirOf(from);
    for (let i = 1; i < dots; i++) d = dirOf(d);
    base = normalize(`${d}/${rest}`);
  } else base = normalize(rest);
  if (!base) return null;
  for (const c of [`${base}.py`, `${base}/__init__.py`]) if (files.has(c)) return c;
  return null;
}

/**
 * Files this file imports: `prefer` = where `name` itself comes from, `nearby` = everything it
 * imports (a method is usually on an imported class). TS/JS and Python for now.
 */
export function importsOf(text: string, from: string, name: string, files: Set<string>): { prefer: string[]; prefName: string; nearby: string[] } {
  const prefer = new Set<string>(), nearby = new Set<string>();
  let prefName = name;
  const add = (file: string | null, clause: string) => {
    if (!file) return;
    nearby.add(file);
    // `{ a as b }`: the definition is named `a` when the code says `b`.
    const alias = new RegExp(`\\b([\\w$]+)\\s+as\\s+${name.replace(/\$/g, '\\$')}\\b`).exec(clause);
    if (alias && alias[1] !== '*' && alias[1] !== 'default') { prefer.add(file); prefName = alias[1]; return; }
    if (new RegExp(`(^|[^\\w$])${name.replace(/\$/g, '\\$')}($|[^\\w$])`).test(clause)) prefer.add(file);
  };
  if (/\.(py|pyi)$/.test(from)) {
    for (const m of text.matchAll(/^\s*from\s+([.\w]+)\s+import\s+\(?([^)\n]+)/gm)) add(resolvePy(from, m[1], files), m[2]);
    for (const m of text.matchAll(/^\s*import\s+([.\w]+)(?:\s+as\s+(\w+))?/gm)) add(resolvePy(from, m[1], files), m[2] ?? m[1]);
  } else {
    for (const m of text.matchAll(/\bimport\s+(?:type\s+)?([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g)) add(resolveJs(from, m[2], files), m[1]);
    for (const m of text.matchAll(/\bexport\s+(?:type\s+)?(\{[^}]*\}|\*(?:\s+as\s+\w+)?)\s+from\s+['"]([^'"]+)['"]/g)) add(resolveJs(from, m[2], files), m[1]);
    for (const m of text.matchAll(/\b(?:const|let|var)\s+([\w${},\s:]+?)\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/g)) add(resolveJs(from, m[2], files), m[1]);
  }
  return { prefer: [...prefer], prefName, nearby: [...nearby] };
}

// ---------- pick list state ----------
interface Pick { name: string; hits: DefHit[]; x: number; y: number; sel: number; from: NavSpot | null }
export const useDefPick = create<{ pick: Pick | null }>(() => ({ pick: null }));

/** Open a candidate: remember where we were, then reveal the name there. */
export function openHit(h: DefHit, name: string, from: NavSpot | null) {
  pushSpot(from);
  useDefPick.setState({ pick: null });
  useStore.getState().openFile(h.path, { line: h.line, col: h.col, len: name.length, flash: true });
}

let seq = 0;

export async function goToDefinitionAt(view: EditorView, w: { from: number; to: number; name: string }) {
  const s = useStore.getState();
  const path = viewFile.get(view);
  if (!s.repo || !path) return;
  const mine = ++seq;
  const { prefer, prefName, nearby } = importsOf(view.state.doc.toString(), path, w.name, new Set(s.files));
  const name = prefName;
  let hits: DefHit[];
  try { hits = await api.findDefinitions(name, path, prefer, nearby); } catch { return; }
  if (mine !== seq) return; // a newer jump started
  const line = view.state.doc.lineAt(w.from);
  const from: NavSpot = { path, line: line.number, col: w.from - line.from + 1 };
  // Already standing on the only definition: nothing to do.
  hits = hits.filter((h) => !(h.path === path && h.line === from.line && Math.abs(h.col - from.col) <= w.name.length));
  if (!hits.length) {
    s.toast(`No definition of “${w.name}” found in this project. It may come from a library.`, 'info', {
      label: `Search for “${w.name}”`,
      run: () => {
        const st = useStore.getState();
        st.setSearch({ query: w.name, opts: { ...st.search.opts, wholeWord: true, regex: false } });
        st.showView('search');
      },
    });
    return;
  }
  // One clear winner (same file, or the file it's imported from, beats the rest by a margin) → jump.
  if (hits.length === 1 || hits[0].score - hits[1].score >= 250) { openHit(hits[0], name, from); return; }
  const c = view.coordsAtPos(w.from);
  useDefPick.setState({
    pick: { name, hits, x: c ? c.left : 200, y: c ? c.bottom + 4 : 200, sel: 0, from },
  });
}

/** F12 / Go › Go to Definition: the name at the cursor of the focused editor. */
export function goToDefinitionAtCursor() {
  const view = activeEditor.view;
  if (!view) return;
  const w = wordAt(view.state.doc, view.state.selection.main.head);
  if (w) void goToDefinitionAt(view, w);
}
