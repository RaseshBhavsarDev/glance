// Lazy chunk: one xterm.js instance bound to one shell session (M11).
import { useEffect, useRef } from 'react';
import { Terminal, type ILink, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import { api } from '../ipc';
import { useStore } from '../store';
import { setSessionId, termHandles, useTerm } from './termState';

const DARK_ANSI = {
  black: '#000000', red: '#cd3131', green: '#0dbc79', yellow: '#e5e510', blue: '#2472c8', magenta: '#bc3fbc',
  cyan: '#11a8cd', white: '#e5e5e5', brightBlack: '#666666', brightRed: '#f14c4c', brightGreen: '#23d18b',
  brightYellow: '#f5f543', brightBlue: '#3b8eea', brightMagenta: '#d670d6', brightCyan: '#29b8db', brightWhite: '#e5e5e5',
};
const LIGHT_ANSI = {
  black: '#000000', red: '#cd3131', green: '#00bc00', yellow: '#949800', blue: '#0451a5', magenta: '#bc05bc',
  cyan: '#0598bc', white: '#555555', brightBlack: '#666666', brightRed: '#cd3131', brightGreen: '#14ce14',
  brightYellow: '#b5ba00', brightBlue: '#0451a5', brightMagenta: '#bc05bc', brightCyan: '#0598bc', brightWhite: '#a5a5a5',
};

const darkMq = window.matchMedia('(prefers-color-scheme: dark)');

function cssVar(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function buildTheme(): ITheme {
  const fg = cssVar('--fg');
  return {
    ...(darkMq.matches ? DARK_ANSI : LIGHT_ANSI),
    background: cssVar('--panel-bg') || cssVar('--sidebar-bg'),
    foreground: fg,
    cursor: fg,
    cursorAccent: cssVar('--sidebar-bg'),
    selectionBackground: cssVar('--selection'),
  };
}

const openWeb = (e: MouseEvent, uri: string) => {
  if (e.metaKey && /^https?:\/\//i.test(uri)) void api.openUrl(uri).catch(() => {});
};

// ---- file-path links: `src/foo.ts:42:7` → open in Glance ----
let fileSetSrc: string[] | null = null;
let fileSet = new Set<string>();
function repoFiles(): Set<string> {
  const files = useStore.getState().files;
  if (files !== fileSetSrc) { fileSetSrc = files; fileSet = new Set(files); }
  return fileSet;
}
const PATH_RE = /[^\s'"`()<>[\]{}:,;|]+(?::(\d+)(?::(\d+))?)?/g;

function filePathLinks(term: Terminal, y: number): ILink[] | undefined {
  const line = term.buffer.active.getLine(y - 1)?.translateToString(true);
  if (!line || !line.includes('.')) return undefined;
  const files = repoFiles();
  if (!files.size) return undefined;
  const root = (useStore.getState().repo?.root ?? '') + '/';
  const links: ILink[] = [];
  for (const m of line.matchAll(PATH_RE)) {
    const full = m[0];
    const lineNo = m[1] ? Number(m[1]) : undefined;
    let p = m[1] ? full.slice(0, full.indexOf(':')) : full;
    if (p.startsWith('./')) p = p.slice(2);
    else if (root.length > 1 && p.startsWith(root)) p = p.slice(root.length);
    if (!files.has(p)) continue;
    const x = (m.index ?? 0) + 1;
    links.push({
      range: { start: { x, y }, end: { x: x + full.length - 1, y } },
      text: full,
      activate: (e) => {
        if (!e.metaKey) return;
        useStore.getState().openFile(p, lineNo ? { line: lineNo } : undefined);
      },
    });
  }
  return links.length ? links : undefined;
}

export default function TerminalView({ sessionKey, active }: { sessionKey: number; active: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);

  useEffect(() => {
    const el = host.current!;
    const term = new Terminal({
      fontFamily: cssVar('--code-font') || 'Menlo, monospace',
      fontSize: 12,
      lineHeight: 1.15,
      scrollback: 5000,
      cursorBlink: false,
      allowProposedApi: false,
      macOptionIsMeta: false,
      theme: buildTheme(),
      linkHandler: { activate: openWeb },
    });
    termRef.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon(openWeb));
    term.registerLinkProvider({ provideLinks: (y, cb) => cb(filePathLinks(term, y)) });

    let id: number | null = null;
    let disposed = false;
    const exited = () => useTerm.getState().sessions.find((s) => s.key === sessionKey)?.exited ?? false;

    // ⌘K clear, ⌘C copy (when there's a selection). ⌘V falls through to the native paste event,
    // which xterm handles itself (bracketed paste, no clipboard-permission prompt).
    term.attachCustomKeyEventHandler((e) => {
      // ⌃` / ⌃⇧` belong to the native menu (toggle / new terminal): don't send them to the shell.
      if (e.ctrlKey && e.code === 'Backquote') return false;
      if (!e.metaKey || e.ctrlKey || e.altKey) return true;
      const k = e.key.toLowerCase();
      if (k === 'k' && !e.shiftKey) {
        if (e.type === 'keydown') { e.preventDefault(); term.clear(); }
        return false;
      }
      if (k === 'c' && !e.shiftKey && term.hasSelection()) {
        if (e.type === 'keydown') { e.preventDefault(); void navigator.clipboard.writeText(term.getSelection()).catch(() => {}); }
        return false;
      }
      return k !== 'v';
    });

    term.open(el);
    try { fit.fit(); } catch { /* hidden */ }

    term.onData((d) => { if (id != null && !exited()) void api.terminalWrite(id, d).catch(() => {}); });
    term.onResize(({ cols, rows }) => { if (id != null && !exited()) void api.terminalResize(id, cols, rows).catch(() => {}); });

    termHandles.set(sessionKey, { focus: () => term.focus(), write: (s) => term.write(s) });

    api.terminalSpawn(term.cols || 80, term.rows || 24, (bytes) => term.write(bytes)).then((sid) => {
      if (disposed) { void api.terminalKill(sid).catch(() => {}); return; }
      id = sid;
      setSessionId(sessionKey, sid);
    }).catch(() => {
      if (!disposed) term.write('\r\n[Could not start the shell]\r\n');
    });

    let t: ReturnType<typeof setTimeout> | null = null;
    const ro = new ResizeObserver(() => {
      if (t) clearTimeout(t);
      t = setTimeout(() => {
        t = null;
        if (el.clientWidth > 0 && el.clientHeight > 0) { try { fit.fit(); } catch { /* ignore */ } }
      }, 50);
    });
    ro.observe(el);

    const onScheme = () => requestAnimationFrame(() => { term.options.theme = buildTheme(); });
    darkMq.addEventListener('change', onScheme);

    return () => {
      disposed = true;
      darkMq.removeEventListener('change', onScheme);
      ro.disconnect();
      if (t) clearTimeout(t);
      termHandles.delete(sessionKey);
      if (id != null && !exited()) void api.terminalKill(id).catch(() => {});
      term.dispose();
      termRef.current = null;
    };
  }, [sessionKey]);

  useEffect(() => {
    if (active) termRef.current?.focus();
  }, [active]);

  return <div ref={host} className="terminal-view" style={{ display: active ? undefined : 'none' }} />;
}
