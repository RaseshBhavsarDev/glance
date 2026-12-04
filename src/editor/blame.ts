// M14 Inline Git blame: faded "Author, 2 days ago • summary" after the cursor's line, a hover card
// with the full commit, and a short form in the editor footer. Blame comes from Rust
// (`git blame --porcelain --contents -`) for the editor's own text, so line numbers always match,
// including unsaved and uncommitted edits. Only file tabs in git repos; toggled from View › Inline Blame.
import { StateEffect, StateField, type Extension, type Text } from '@codemirror/state';
import {
  Decoration, EditorView, ViewPlugin, WidgetType, showTooltip, type Tooltip, type ViewUpdate,
} from '@codemirror/view';
import { api, type BlameCommit, type BlameResult } from '../ipc';
import { useStore } from '../store';
import { viewPaths } from './buffers';

/** Don't blame very large buffers (the editor caps files at 2 MB anyway). */
const MAX_CHARS = 2_000_000;
/** Wait after typing / a live reload before re-blaming. */
const EDIT_DELAY = 700;

interface Data { doc: Text; result: BlameResult }
interface BlameState { data: Data | null; hover: boolean }

const setData = StateEffect.define<Data>();
const setHover = StateEffect.define<boolean>();

/** Blame of the cursor's line, or null when there is none for the current text. */
function commitAtCursor(state: { doc: Text; selection: { main: { head: number } } }, b: BlameState): BlameCommit | null {
  const d = b.data;
  if (!d || d.doc !== state.doc) return null; // stale: the text changed since it was blamed
  const n = state.doc.lineAt(state.selection.main.head).number;
  const idx = d.result.lines[n - 1];
  return idx == null ? null : d.result.commits[idx] ?? null;
}

// ---- Formatting ----
const rtf = typeof Intl !== 'undefined' && 'RelativeTimeFormat' in Intl
  ? new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }) : null;

export function relTime(sec: number, nowMs = Date.now()): string {
  const d = Math.round(sec - nowMs / 1000); // negative = past
  const a = Math.abs(d);
  const [v, u]: [number, Intl.RelativeTimeFormatUnit] =
    a < 60 ? [d, 'second'] : a < 3600 ? [d / 60, 'minute'] : a < 86400 ? [d / 3600, 'hour']
      : a < 86400 * 30 ? [d / 86400, 'day'] : a < 86400 * 365 ? [d / (86400 * 30), 'month'] : [d / (86400 * 365), 'year'];
  if (a < 45) return 'just now';
  return rtf ? rtf.format(Math.round(v), u) : `${Math.round(Math.abs(v))} ${u}s ago`;
}

const absTime = (sec: number) => new Date(sec * 1000).toLocaleString(undefined, {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

const firstName = (n: string) => n.trim().split(/\s+/)[0] || n;

export function inlineText(c: BlameCommit): string {
  return c.uncommitted ? 'You · Not committed yet' : `${c.author}, ${relTime(c.time)} • ${c.summary}`;
}
export function footerText(c: BlameCommit): string {
  return c.uncommitted ? 'Not committed yet' : `${firstName(c.author)}, ${relTime(c.time)}`;
}

// ---- Hover card ----
const AVATAR = ['#4c8dff', '#c0841a', '#2f9e74', '#c2557a', '#7a6ff0', '#1f9bb5'];
function avatarColor(key: string) {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
  return AVATAR[Math.abs(h) % AVATAR.length];
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string) {
  const e = document.createElement(tag);
  e.className = cls;
  if (text != null) e.textContent = text; // commit text is untrusted: never innerHTML
  return e;
}

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

function card(c: BlameCommit): HTMLElement {
  const root = el('div', 'cm-blame-card');
  const hd = el('div', 'bc-head');
  const initials = c.uncommitted ? 'Y'
    : c.author.trim().split(/\s+/).slice(0, 2).map((w) => w[0] ?? '').join('').toUpperCase() || '?';
  const av = el('span', 'bc-avatar', initials);
  av.style.background = c.uncommitted ? 'var(--git-modified)' : avatarColor(c.email || c.author);
  const who = el('div', 'bc-who');
  if (c.uncommitted) {
    who.append(el('div', 'bc-name', 'Not committed yet'), el('div', 'bc-email', 'Changed since the last commit'));
    hd.append(av, who);
    root.append(hd, el('div', 'bc-body', 'This line is only in your working copy. Commit it to give it an author and date.'));
    return root;
  }
  who.append(el('div', 'bc-name', c.author || 'Unknown'));
  if (c.email) who.append(el('div', 'bc-email', c.email));
  hd.append(av, who);
  root.append(hd, el('div', 'bc-date', `${relTime(c.time)} · ${absTime(c.time)}`));
  const [subject, ...rest] = (c.body || c.summary).split('\n');
  root.append(el('div', 'bc-subject', subject));
  const body = rest.join('\n').trim();
  if (body) root.append(el('div', 'bc-body', body));
  const ft = el('div', 'bc-foot');
  const btn = el('button', 'bc-copy', 'Copy SHA');
  btn.type = 'button';
  btn.onclick = async () => { btn.textContent = (await copyText(c.sha)) ? 'Copied' : 'Copy failed'; };
  ft.append(el('span', 'bc-sha', c.sha.slice(0, 7)), btn);
  root.append(ft);
  return root;
}

// ---- Hover state (shared by the inline text and the card, so moving between them keeps it open) ----
const hideTimers = new WeakMap<EditorView, number>();
function hoverOn(view: EditorView) {
  window.clearTimeout(hideTimers.get(view));
  if (!view.state.field(blameField, false)?.hover) view.dispatch({ effects: setHover.of(true) });
}
function hoverOff(view: EditorView) {
  window.clearTimeout(hideTimers.get(view));
  hideTimers.set(view, window.setTimeout(() => {
    if (view.state.field(blameField, false)?.hover) view.dispatch({ effects: setHover.of(false) });
  }, 250));
}

class InlineWidget extends WidgetType {
  constructor(readonly text: string, readonly uncommitted: boolean) { super(); }
  eq(o: InlineWidget) { return o.text === this.text && o.uncommitted === this.uncommitted; }
  toDOM(view: EditorView) {
    const s = el('span', this.uncommitted ? 'cm-blame-inline cm-blame-uncommitted' : 'cm-blame-inline', this.text);
    s.setAttribute('aria-hidden', 'true');
    s.onmouseenter = () => hoverOn(view);
    s.onmouseleave = () => hoverOff(view);
    return s;
  }
  ignoreEvent() { return false; }
}

const blameField = StateField.define<BlameState>({
  create: () => ({ data: null, hover: false }),
  update(v, tr) {
    let next = v;
    for (const e of tr.effects) {
      if (e.is(setData)) next = { ...next, data: e.value };
      else if (e.is(setHover)) next = { ...next, hover: e.value };
    }
    // Moving the cursor or editing closes the card.
    if (next.hover && (tr.docChanged || tr.selection) && !tr.effects.some((e) => e.is(setHover))) next = { ...next, hover: false };
    return next;
  },
  provide: (f) => [
    EditorView.decorations.compute([f, 'doc', 'selection'], (state) => {
      const c = commitAtCursor(state, state.field(f));
      if (!c) return Decoration.none;
      const line = state.doc.lineAt(state.selection.main.head);
      return Decoration.set([
        Decoration.widget({ widget: new InlineWidget(inlineText(c), c.uncommitted), side: 1 }).range(line.to),
      ]);
    }),
    showTooltip.compute([f, 'doc', 'selection'], (state): Tooltip | null => {
      const b = state.field(f);
      const c = b.hover ? commitAtCursor(state, b) : null;
      if (!c) return null;
      const pos = state.doc.lineAt(state.selection.main.head).to;
      return {
        pos, above: false, strictSide: false, arrow: false,
        create: (view) => {
          const dom = card(c);
          dom.onmouseenter = () => hoverOn(view);
          dom.onmouseleave = () => hoverOff(view);
          return { dom, offset: { x: 24, y: 4 } };
        },
      };
    }),
  ],
});

/** Fetches blame for the view's text: on open, after edits/reloads settle, and when HEAD moves. */
const fetcher = ViewPlugin.fromClass(class {
  timer = 0;
  gen = 0;
  unsub: () => void;
  constructor(readonly view: EditorView) {
    this.schedule(0);
    this.unsub = useStore.subscribe((s, prev) => {
      if (s.status?.head !== prev.status?.head) this.schedule(200);
    });
  }
  update(u: ViewUpdate) {
    if (u.docChanged) this.schedule(EDIT_DELAY);
    if (u.docChanged || u.selectionSet || u.transactions.some((t) => t.effects.some((e) => e.is(setData)))) this.footer();
  }
  footer() {
    const c = commitAtCursor(this.view.state, this.view.state.field(blameField));
    useStore.getState().setBlameText(c ? footerText(c) : null);
  }
  schedule(ms: number) {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.run(), ms);
  }
  async run() {
    const path = viewPaths.get(this.view);
    const { repo } = useStore.getState();
    const doc = this.view.state.doc;
    if (!path || !repo?.git || doc.length > MAX_CHARS) return;
    const gen = ++this.gen;
    try {
      const result = await api.blameFile(path, doc.toString());
      // Drop late answers: a newer request ran, or the text changed meanwhile.
      if (gen !== this.gen || this.view.state.doc !== doc) return;
      this.view.dispatch({ effects: setData.of({ doc, result }) });
    } catch {
      /* blame is decoration only: no toast (e.g. git missing, timeout) */
    }
  }
  destroy() {
    window.clearTimeout(this.timer);
    window.clearTimeout(hideTimers.get(this.view));
    this.gen++;
    this.unsub();
    useStore.getState().setBlameText(null);
  }
});

/** The inline-blame extension for a file view (put it in a compartment so it can be toggled). */
export function inlineBlame(): Extension {
  return [blameField, fetcher];
}
