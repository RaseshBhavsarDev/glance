// M8 Markdown preview (lazy chunk). Pipeline: markdown-it → DOMPurify (inert DOM fragment) →
// post-process (images, inputs) → attach → async code highlighting + Mermaid (lazy).
// Nothing remote is fetched unless the user clicks "Load remote images" for this view.
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import MarkdownIt, { type MarkdownIt as MdInstance } from 'markdown-it';
import footnote from 'markdown-it-footnote';
import anchor from 'markdown-it-anchor';
import DOMPurify from 'dompurify';
import { highlightCode } from '@lezer/highlight';
import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { EditorView } from '@codemirror/view';
import { StyleModule } from 'style-mod';
import { api, ignore, onRepoChanged } from '../ipc';
import { useStore, dirname, isMarkdownPath, type Tab } from '../store';
import { highlightStyles } from './theme-factory';
import { useDarkMode } from './common';
import { EditorMessage, describe } from './Message';
import './markdown.css';

// ---------- markdown-it ----------
const slugify = (s: string) =>
  s.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');

type MdPlugin = (md: MdInstance) => void;

/** GFM task lists → read-only checkboxes. */
const taskLists: MdPlugin = (md) => {
  md.core.ruler.after('inline', 'task-lists', (state) => {
    const toks = state.tokens;
    for (let i = 2; i < toks.length; i++) {
      const t = toks[i];
      if (t.type !== 'inline' || toks[i - 1].type !== 'paragraph_open' || toks[i - 2].type !== 'list_item_open') continue;
      const first = t.children?.[0];
      const m = first && first.type === 'text' ? /^\[([ xX])\](?:[ \t]|$)/.exec(first.content) : null;
      if (!first || !m) continue;
      first.content = first.content.slice(m[0].length);
      const box = new state.Token('html_inline', '', 0);
      box.content = `<input type="checkbox" class="task-list-item-checkbox" disabled${m[1] === ' ' ? '' : ' checked'}> `;
      t.children!.unshift(box);
      const li = toks[i - 2];
      li.attrJoin('class', 'task-list-item');
      for (let j = i - 3; j >= 0; j--) {
        const p = toks[j];
        if ((p.type === 'bullet_list_open' || p.type === 'ordered_list_open') && p.level === li.level - 1) {
          p.attrJoin('class', 'contains-task-list');
          break;
        }
      }
    }
  });
};

/** `data-line` (0-based source line) on block elements, for split-view scroll sync. */
const sourceLines: MdPlugin = (md) => {
  md.core.ruler.push('source-lines', (state) => {
    for (const t of state.tokens) {
      if (t.map && t.nesting !== -1 && t.type !== 'inline') t.attrSet('data-line', String(t.map[0]));
    }
  });
};

const md = new MarkdownIt({ html: true, linkify: true, typographer: false })
  .use(footnote)
  .use(anchor, { slugify })
  .use(taskLists)
  .use(sourceLines);

// ---------- sanitising ----------
// Only http(s), mailto, #fragments and relative URLs survive (data:image is allowed for <img> by DOMPurify).
const ALLOWED_URI_REGEXP = /^(?:(?:https?|mailto):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;
const PURIFY = {
  FORBID_TAGS: [
    'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'form', 'style', 'link', 'meta', 'base',
    'svg', 'math', 'video', 'audio', 'source', 'picture', 'track', 'template', 'button', 'select',
    'textarea', 'option', 'dialog', 'portal',
  ],
  FORBID_ATTR: ['style', 'srcset', 'poster', 'action', 'formaction', 'background', 'ping', 'target'],
  ALLOWED_URI_REGEXP,
  SANITIZE_NAMED_PROPS: true, // ids → "user-content-…" (no DOM clobbering)
  RETURN_DOM_FRAGMENT: true as const,
};

function sanitize(html: string): DocumentFragment {
  // DOMPurify parses into an inert document; nothing loads until we attach the fragment.
  const frag = DOMPurify.sanitize(html, PURIFY) as DocumentFragment;
  frag.querySelectorAll('*').forEach((el) => {
    for (const a of Array.from(el.attributes)) if (/^on/i.test(a.name)) el.removeAttribute(a.name);
  });
  frag.querySelectorAll('input').forEach((el) => {
    if ((el.getAttribute('type') ?? '').toLowerCase() !== 'checkbox') { el.remove(); return; }
    for (const a of Array.from(el.attributes)) {
      if (!['type', 'checked', 'class', 'disabled'].includes(a.name)) el.removeAttribute(a.name);
    }
    el.setAttribute('disabled', '');
  });
  return frag;
}

// ---------- paths ----------
/** Resolve a link/image target against the Markdown file. Leading `/` = repo root. Null if it escapes. */
function resolveRel(mdPath: string, ref: string): string | null {
  let raw = ref;
  try { raw = decodeURIComponent(ref); } catch { /* keep raw */ }
  const base = raw.startsWith('/') ? [] : dirname(mdPath).split('/').filter(Boolean);
  for (const seg of raw.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') { if (!base.length) return null; base.pop(); } else base.push(seg);
  }
  return base.length ? base.join('/') : null;
}
const isRemote = (u: string) => /^(?:https?:)?\/\//i.test(u);
const hasScheme = (u: string) => /^[a-z][a-z0-9+.-]*:/i.test(u);

// ---------- code highlighting ----------
async function highlightBlock(code: HTMLElement, lang: string, dark: boolean, alive: () => boolean) {
  const desc = LanguageDescription.matchLanguageName(languages, lang, true);
  const hs = highlightStyles[dark ? 'dark' : 'light'];
  if (!desc || !hs) return;
  const support = await desc.load().catch(() => null);
  if (!support || !alive()) return;
  if (hs.module) StyleModule.mount(document, hs.module);
  const text = code.textContent ?? '';
  const tree = support.language.parser.parse(text);
  const out = document.createDocumentFragment();
  highlightCode(text, tree, hs, (t, cls) => {
    if (!cls) { out.append(t); return; }
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = t;
    out.append(span);
  }, () => out.append('\n'));
  code.replaceChildren(out);
}

// ---------- mermaid (lazy) ----------
let mermaidSeq = 0;
type Mermaid = typeof import('mermaid')['default'];
let mermaidP: Promise<Mermaid> | null = null;

async function renderMermaid(blocks: HTMLElement[], dark: boolean, alive: () => boolean) {
  mermaidP ??= import('mermaid').then((m) => m.default);
  const mermaid = await mermaidP;
  if (!alive()) return;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: dark ? 'dark' : 'default',
    htmlLabels: false,
    flowchart: { htmlLabels: false },
    fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
  });
  for (const pre of blocks) {
    if (!alive()) return;
    const src = pre.textContent ?? '';
    const id = `glance-mermaid-${++mermaidSeq}`;
    try {
      const { svg } = await mermaid.render(id, src);
      // Sanitise, then show as an <img>: an SVG image can't run script or touch the page.
      const frag = DOMPurify.sanitize(svg, {
        USE_PROFILES: { svg: true, svgFilters: true }, RETURN_DOM_FRAGMENT: true,
      }) as DocumentFragment;
      const root = frag.querySelector('svg');
      if (!root) throw new Error('empty diagram');
      root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      const xml = new XMLSerializer().serializeToString(root);
      const img = document.createElement('img');
      img.className = 'md-mermaid';
      img.alt = 'Mermaid diagram';
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
      const w = parseFloat(root.style.maxWidth || root.getAttribute('width') || '');
      if (w > 0) img.style.maxWidth = `min(100%, ${w}px)`;
      pre.replaceWith(img);
    } catch (e) {
      pre.classList.add('md-mermaid-error');
      pre.title = `Mermaid: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      document.getElementById(id)?.remove();
      document.getElementById(`d${id}`)?.remove();
    }
  }
}

// ---------- component ----------
const scrollMemo = new Map<string, number>();

export default function MarkdownView({ tab, syncScroll }: { tab: Tab; syncScroll: boolean }) {
  const res = tab.kind === 'file' ? tab.content : tab.diff?.modified ?? null;
  // Content may be evicted (LRU); the store reloads on activate — nudge it if it never arrives.
  useEffect(() => {
    if (res || tab.error) return;
    const t = setTimeout(() => { void useStore.getState().loadTab(tab.id); }, 600);
    return () => clearTimeout(t);
  }, [res, tab.error, tab.id]);

  if (tab.error) return <EditorMessage text={tab.error} path={tab.path} />;
  if (!res) return <div className="editor-loading" />;
  if (res.kind !== 'text') return <EditorMessage text={describe(res)} path={tab.path} />;
  return <Preview tab={tab} text={res.content} syncScroll={syncScroll} />;
}

function Preview({ tab, text, syncScroll }: { tab: Tab; text: string; syncScroll: boolean }) {
  const scroller = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const dark = useDarkMode();
  const [allowRemote, setAllowRemote] = useState(false);
  const [remoteCount, setRemoteCount] = useState(0);
  const [imgNonce, setImgNonce] = useState(0);
  const images = useRef(new Map<string, Promise<string>>());
  const gen = useRef(0);
  const first = useRef(true);

  // Drop cached local images that changed on disk.
  useEffect(() => {
    let un: (() => void) | null = null, dead = false;
    onRepoChanged((e) => {
      let hit = false;
      for (const p of e.paths) if (images.current.delete(p)) hit = true;
      if (hit) setImgNonce((n) => n + 1);
    }).then((u) => { if (dead) u(); else un = u; }).catch(ignore);
    return () => { dead = true; un?.(); };
  }, []);

  // Render (initial, live refresh, theme change, remote-image opt-in).
  useEffect(() => {
    const sc = scroller.current!, host = body.current!;
    const myGen = ++gen.current;
    const alive = () => gen.current === myGen;
    const top = first.current ? scrollMemo.get(tab.id) ?? 0 : sc.scrollTop;
    first.current = false;

    const frag = sanitize(md.render(text));
    let remote = 0;
    frag.querySelectorAll('img').forEach((img) => {
      const src = (img.getAttribute('src') ?? '').trim();
      img.removeAttribute('src');
      img.setAttribute('loading', 'lazy');
      if (/^data:image\//i.test(src)) { img.setAttribute('src', src); return; }
      if (isRemote(src)) {
        remote++;
        if (allowRemote && /^https:\/\//i.test(src)) { img.setAttribute('src', src); return; }
        img.replaceWith(placeholder(img, src, allowRemote ? 'Insecure http:// image not loaded' : 'Remote image blocked'));
        return;
      }
      const path = !src || hasScheme(src) ? null : resolveRel(tab.path, src.split(/[?#]/)[0]);
      if (!path) { img.replaceWith(placeholder(img, src, 'Image not available')); return; }
      img.dataset.local = path;
      img.classList.add('md-img-loading');
    });
    host.replaceChildren(frag);
    sc.scrollTop = top;
    setRemoteCount(remote);

    // Local images via read_image (data URLs), cached per view.
    host.querySelectorAll<HTMLImageElement>('img[data-local]').forEach((img) => {
      const path = img.dataset.local!;
      let p = images.current.get(path);
      if (!p) { p = api.readImage(path); images.current.set(path, p); p.catch(() => images.current.delete(path)); }
      p.then((url) => { if (alive()) { img.src = url; img.classList.remove('md-img-loading'); } })
        .catch((e) => { if (alive()) img.replaceWith(placeholder(img, path, typeof e === 'string' ? e : 'Image not available')); });
    });

    // Code blocks.
    const mermaid: HTMLElement[] = [];
    host.querySelectorAll<HTMLElement>('pre > code').forEach((code) => {
      const lang = /(?:^|\s)language-([^\s]+)/.exec(code.className)?.[1];
      if (!lang) return;
      if (lang.toLowerCase() === 'mermaid') mermaid.push(code.parentElement!);
      else void highlightBlock(code, lang, dark, alive);
    });
    if (mermaid.length) void renderMermaid(mermaid, dark, alive);
  }, [text, dark, allowRemote, imgNonce, tab.id, tab.path]);

  // Remember scroll per tab (survives mode switches / tab switches).
  useEffect(() => {
    const sc = scroller.current!;
    return () => { scrollMemo.set(tab.id, sc.scrollTop); };
  }, [tab.id]);

  // Split view: line-based scroll sync with the CodeMirror source on the left.
  useEffect(() => {
    if (!syncScroll) return;
    const sc = scroller.current!;
    const split = sc.closest('.md-split');
    if (!split) return;
    let ignoreSrcUntil = 0, ignorePrevUntil = 0;
    const editor = (): EditorView | null => {
      const el = split.querySelector('.cm-editor');
      return el ? EditorView.findFromDOM(el as HTMLElement) : null;
    };
    const anchors = () => {
      const base = sc.getBoundingClientRect().top - sc.scrollTop;
      const out: { line: number; top: number }[] = [];
      body.current!.querySelectorAll<HTMLElement>('[data-line]').forEach((el) => {
        const line = Number(el.dataset.line);
        const r = el.getBoundingClientRect();
        if (r.height === 0 && r.width === 0) return;
        const top = r.top - base;
        if (out.length && line <= out[out.length - 1].line) return; // keep monotonic
        out.push({ line, top });
      });
      return out;
    };
    const fromSource = (view: EditorView) => {
      const s = view.scrollDOM;
      if (s.scrollTop + s.clientHeight >= s.scrollHeight - 2) { sc.scrollTop = sc.scrollHeight; return; }
      const h = s.getBoundingClientRect().top - view.documentTop;
      const block = view.lineBlockAtHeight(Math.max(0, h));
      const line = view.state.doc.lineAt(block.from).number - 1 + Math.max(0, Math.min(1, (h - block.top) / (block.height || 1)));
      const a = anchors();
      if (!a.length) return;
      let i = 0;
      while (i + 1 < a.length && a[i + 1].line <= line) i++;
      const p = a[i], n = a[i + 1];
      const y = n && line >= p.line ? p.top + (n.top - p.top) * ((line - p.line) / (n.line - p.line)) : p.top;
      sc.scrollTop = Math.max(0, y);
    };
    const fromPreview = (view: EditorView) => {
      const s = view.scrollDOM;
      if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 2) { s.scrollTop = s.scrollHeight; return; }
      const a = anchors();
      if (!a.length) return;
      const y = sc.scrollTop;
      let i = 0;
      while (i + 1 < a.length && a[i + 1].top <= y) i++;
      const p = a[i], n = a[i + 1];
      const line = n && y >= p.top ? p.line + (n.line - p.line) * ((y - p.top) / ((n.top - p.top) || 1)) : p.line;
      const doc = view.state.doc;
      const ln = Math.max(1, Math.min(doc.lines, Math.floor(line) + 1));
      const block = view.lineBlockAt(doc.line(ln).from);
      const offset = view.documentTop - s.getBoundingClientRect().top + s.scrollTop;
      s.scrollTop = block.top + (line - Math.floor(line)) * block.height + offset;
    };
    const onScroll = (e: Event) => {
      const now = performance.now();
      const view = editor();
      if (!view) return;
      if (e.target === view.scrollDOM) {
        if (now < ignoreSrcUntil) return;
        ignorePrevUntil = now + 80;
        fromSource(view);
      } else if (e.target === sc) {
        if (now < ignorePrevUntil) return;
        ignoreSrcUntil = now + 80;
        fromPreview(view);
      }
    };
    split.addEventListener('scroll', onScroll, true);
    return () => split.removeEventListener('scroll', onScroll, true);
  }, [syncScroll]);

  // Links: #anchor → scroll; relative → Glance tab; http(s) → browser; everything else ignored.
  const onClick = (e: MouseEvent) => {
    const a = (e.target as Element).closest('a');
    if (!a) return;
    e.preventDefault();
    const href = (a.getAttribute('href') ?? '').trim();
    if (!href) return;
    if (href.startsWith('#')) { scrollToId(href.slice(1)); return; }
    if (/^https?:\/\//i.test(href)) { api.openUrl(href).catch(ignore); return; }
    if (hasScheme(href) || href.startsWith('//')) return;
    const hash = href.includes('#') ? href.slice(href.indexOf('#') + 1) : '';
    const target = resolveRel(tab.path, href.split(/[?#]/)[0]);
    if (!target) return;
    if (target === tab.path) { if (hash) scrollToId(hash); return; }
    const s = useStore.getState();
    if (!s.files.includes(target)) { s.toast(`File not found: ${target}`); return; }
    s.openFile(target, { preview: false });
    if (isMarkdownPath(target)) {
      const id = useStore.getState().activeId;
      if (id) useStore.getState().setMdMode(id, 'preview');
    }
  };
  const scrollToId = (raw: string) => {
    let id = raw;
    try { id = decodeURIComponent(raw); } catch { /* keep raw */ }
    const host = body.current!;
    const el = host.querySelector(`[id="user-content-${CSS.escape(id)}"]`) ?? host.querySelector(`[id="${CSS.escape(id)}"]`)
      ?? host.querySelector(`[name="user-content-${CSS.escape(id)}"]`);
    el?.scrollIntoView({ block: 'start' });
  };

  return (
    <div className="md-scroller" ref={scroller}>
      {remoteCount > 0 && !allowRemote && (
        <div className="md-remote-bar">
          <span>{remoteCount} remote image{remoteCount === 1 ? '' : 's'} blocked.</span>
          <button className="md-remote-btn" onClick={() => setAllowRemote(true)}>Load remote images</button>
        </div>
      )}
      <div className="markdown-body" ref={body} onClick={onClick} />
    </div>
  );
}

function placeholder(img: Element, src: string, why: string): HTMLElement {
  const span = document.createElement('span');
  span.className = 'md-img-placeholder';
  span.textContent = img.getAttribute('alt') || 'image';
  span.title = `${why}: ${src}`;
  return span;
}
