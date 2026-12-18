import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { dirname, useStore, type ExplorerEdit } from '../store';
import type { ChangeCode, DirListing } from '../ipc';
import { FileIcon, IconChevronRight, IconCollapseAll, IconNewFile, IconNewFolder, IconRefresh } from '../icons';
import { gitColorVar, statusMap } from './git';
import { ROW_HEIGHT, useWindow } from './useWindow';
import { ContextMenu, type MenuItem } from '../overlays/ContextMenu';
import { showHistory } from './historyState';
import {
  commitEdit, copyPath, deleteEntry, duplicate, lowerBound, newEntry, reveal, startRename, validateName,
} from './explorerOps';

interface DirEntry { name: string; path: string }
interface Children { dirs: DirEntry[]; files: string[] }

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const baseOf = (f: string) => f.slice(f.lastIndexOf('/') + 1);


/**
 * Lazily computed directory listings over the (sorted) flat file list: no full tree is built.
 * Files under `dir/` form a contiguous range of the sorted array, found by binary search; only
 * directories that are actually expanded get a (small, cached) children listing.
 */
const childCache = new WeakMap<string[], Map<string, Children>>();
function childrenOf(files: string[], dir: string): Children {
  let cache = childCache.get(files);
  if (!cache) { cache = new Map(); childCache.set(files, cache); }
  const hit = cache.get(dir);
  if (hit) return hit;
  const prefix = dir ? `${dir}/` : '';
  const from = prefix ? lowerBound(files, prefix) : 0;
  const dirs: DirEntry[] = [];
  const out: string[] = [];
  let lastDir = '';
  for (let i = from; i < files.length; i++) {
    const f = files[i];
    if (prefix && !f.startsWith(prefix)) break;
    const slash = f.indexOf('/', prefix.length);
    if (slash < 0) { if (f.length > prefix.length) out.push(f); continue; }
    const name = f.slice(prefix.length, slash);
    // All entries of one subdirectory are contiguous in the sorted list.
    if (name !== lastDir) { lastDir = name; dirs.push({ name, path: prefix + name }); }
  }
  dirs.sort((a, b) => collator.compare(a.name, b.name));
  out.sort((a, b) => collator.compare(baseOf(a), baseOf(b)));
  const res = { dirs, files: out };
  cache.set(dir, res);
  return res;
}

interface Row { path: string; name: string; depth: number; dir: boolean; input?: 'newFile' | 'newFolder'; ignored?: boolean }

/**
 * Git-ignored entries (shown dimmed, like Cursor). Ignored files sit in the tree's file list;
 * wholly ignored folders (`node_modules`, `dist`…) are added as a `dir/` marker so they show up
 * as folders, and their contents are listed only when expanded (`lazy`, loaded via `list_dir`).
 */
interface IgnoreInfo { files: Set<string>; dirs: Set<string>; lazy: Record<string, DirListing> }

/** Inside (or equal to) a wholly ignored folder: its contents come from `list_dir`. */
function inIgnoredDir(path: string, dirs: Set<string>): boolean {
  if (!dirs.size) return false;
  for (let p = path; p; p = dirname(p)) if (dirs.has(p)) return true;
  return false;
}

/**
 * Flatten the expanded part of the tree into the list of visible rows. `extraDirs` are empty
 * folders created this session (not in the file list); `edit` adds the inline "new" input row.
 */
function flatten(
  files: string[], expanded: Record<string, boolean>, extraDirs: string[], edit: ExplorerEdit | null, ign: IgnoreInfo,
): Row[] {
  const rows: Row[] = [];
  const newIn = edit && edit.kind !== 'rename' ? edit : null;
  const walk = (dir: string, depth: number, inLazy: boolean) => {
    const lazy = inLazy || (dir !== '' && ign.dirs.has(dir));
    let c: Children;
    if (lazy) {
      const l = ign.lazy[dir];
      if (!l) return; // still loading
      const pre = `${dir}/`;
      c = {
        dirs: l.dirs.map((n) => ({ name: n, path: pre + n })).sort((a, b) => collator.compare(a.name, b.name)),
        files: l.files.map((n) => pre + n).sort((a, b) => collator.compare(baseOf(a), baseOf(b))),
      };
    } else c = childrenOf(files, dir);
    let dirs = c.dirs;
    const extra = extraDirs.filter((d) => dirname(d) === dir && !dirs.some((x) => x.path === d));
    if (extra.length) {
      dirs = [...dirs, ...extra.map((d) => ({ name: baseOf(d), path: d }))]
        .sort((a, b) => collator.compare(a.name, b.name));
    }
    if (newIn && newIn.dir === dir) {
      rows.push({ path: `\0new:${dir}`, name: '', depth, dir: newIn.kind === 'newFolder', input: newIn.kind });
    }
    for (const d of dirs) {
      const ignored = lazy || ign.dirs.has(d.path);
      rows.push({ path: d.path, name: d.name, depth, dir: true, ignored });
      if (expanded[d.path]) walk(d.path, depth + 1, lazy);
    }
    for (const f of c.files) rows.push({ path: f, name: baseOf(f), depth, dir: false, ignored: lazy || ign.files.has(f) });
  };
  walk('', 0, false);
  return rows;
}

/** Folder decoration: the "strongest" change among descendants. */
function dirDecorations(map: Map<string, ChangeCode>): Map<string, ChangeCode> {
  const rank: Record<ChangeCode, number> = { '!': 5, D: 4, M: 3, T: 3, R: 2, C: 2, A: 1, U: 1 };
  const out = new Map<string, ChangeCode>();
  for (const [p, code] of map) {
    let i = p.lastIndexOf('/');
    while (i > 0) {
      const d = p.slice(0, i);
      const cur = out.get(d);
      if (!cur || rank[code] > rank[cur]) out.set(d, code);
      i = d.lastIndexOf('/');
    }
  }
  return out;
}

const INDENT = 8;
const padFor = (depth: number) => 8 + depth * INDENT + (depth > 0 ? 8 : 0);

export function Explorer() {
  const repo = useStore((s) => s.repo);
  const files = useStore((s) => s.files);
  const status = useStore((s) => s.status);
  const expanded = useStore((s) => s.expanded);
  const activeId = useStore((s) => s.activeId);
  const extraDirs = useStore((s) => s.extraDirs);
  const edit = useStore((s) => s.explorerEdit);
  const explorerSel = useStore((s) => s.explorerSel);
  const ignored = useStore((s) => s.ignored);
  const lazyDirs = useStore((s) => s.lazyDirs);
  const [open, setOpen] = useState(true);
  const [menu, setMenu] = useState<{ x: number; y: number; row: Row | null } | null>(null);
  // Tree's file list = tracked/untracked files + ignored files + `dir/` markers for ignored folders.
  const treeFiles = useMemo(() => {
    if (!ignored.files.length && !ignored.dirs.length) return files;
    return [...files, ...ignored.files, ...ignored.dirs.map((d) => `${d}/`)].sort();
  }, [files, ignored]);
  const ignoreSets = useMemo(() => ({ files: new Set(ignored.files), dirs: new Set(ignored.dirs) }), [ignored]);
  const rows = useMemo(
    () => flatten(treeFiles, expanded, extraDirs, edit, { ...ignoreSets, lazy: lazyDirs }),
    [treeFiles, expanded, extraDirs, edit, ignoreSets, lazyDirs],
  );
  // List expanded ignored folders on demand (node_modules is never read until you open it).
  const loading = useRef(new Set<string>());
  useEffect(() => {
    for (const d of Object.keys(expanded)) {
      if (!expanded[d] || lazyDirs[d] || loading.current.has(d) || !inIgnoredDir(d, ignoreSets.dirs)) continue;
      loading.current.add(d);
      void useStore.getState().loadDir(d).finally(() => loading.current.delete(d));
    }
  }, [expanded, lazyDirs, ignoreSets]);
  const fileMap = statusMap(status);
  const dirMap = useMemo(() => dirDecorations(fileMap), [fileMap]);
  const activePath = activeId?.startsWith('file:') ? activeId.slice(5) : null;
  const win = useWindow(open ? rows.length : 0);
  const treeEl = useRef<HTMLDivElement | null>(null);
  const winRef = win.ref;
  const setTree = useCallback((n: HTMLDivElement | null) => { treeEl.current = n; winRef(n); }, [winRef]);
  const sel = explorerSel;

  const ensureVisible = useCallback((i: number, center = false) => {
    const el = treeEl.current;
    if (!el || i < 0) return;
    const top = i * ROW_HEIGHT;
    const out = top < el.scrollTop || top + ROW_HEIGHT > el.scrollTop + el.clientHeight;
    if (center && out) el.scrollTop = Math.max(0, top - (el.clientHeight - ROW_HEIGHT) / 2);
    else if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_HEIGHT - el.clientHeight;
  }, []);

  // Auto reveal (like VS Code / Cursor): when a file becomes the active tab, or the Files view
  // is shown, expand its parent folders, select it and scroll it into view. The scroll waits
  // for the expanded rows to exist, and only happens once per reveal, so later file-list
  // refreshes don't yank the tree back while you're browsing elsewhere.
  const pendingReveal = useRef<string | null>(null);
  useEffect(() => {
    if (!activePath) return;
    const s = useStore.getState();
    const parts = activePath.split('/');
    let exp: Record<string, boolean> | null = null;
    for (let n = 1; n < parts.length; n++) {
      const dir = parts.slice(0, n).join('/');
      if (!s.expanded[dir]) (exp ??= { ...s.expanded })[dir] = true;
    }
    if (exp) useStore.setState({ expanded: exp });
    s.setExplorerSel(activePath);
    pendingReveal.current = activePath;
  }, [activePath]);
  useEffect(() => {
    const p = pendingReveal.current;
    if (!p || !open) return;
    const i = rows.findIndex((r) => !r.dir && r.path === p);
    if (i < 0) return; // rows not built yet (or file not listed); retry on the next rows change
    pendingReveal.current = null;
    // Wait a frame so the tree has its height after the sidebar/view mounts.
    requestAnimationFrame(() => ensureVisible(i, true));
  }, [rows, open, activePath, ensureVisible]);

  // Bring the inline input into view when an edit starts.
  useEffect(() => {
    if (!edit) return;
    if (!open) setOpen(true);
    const i = edit.kind === 'rename' ? rows.findIndex((r) => r.path === edit.path) : rows.findIndex((r) => r.input);
    ensureVisible(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit]);

  const endEdit = useCallback(() => {
    useStore.getState().setExplorerEdit(null);
    requestAnimationFrame(() => treeEl.current?.focus({ preventScroll: true }));
  }, []);

  const onRowMenu = useCallback((e: React.MouseEvent, row: Row) => {
    e.preventDefault();
    e.stopPropagation();
    useStore.getState().setExplorerSel(row.path);
    setMenu({ x: e.clientX, y: e.clientY, row });
  }, []);

  const menuItems = (row: Row | null): MenuItem[] => {
    const path = row?.path ?? '';
    const dir = row ? (row.dir ? row.path : dirname(row.path)) : '';
    const items: MenuItem[] = [
      { label: 'New File…', run: () => newEntry('newFile', dir) },
      { label: 'New Folder…', run: () => newEntry('newFolder', dir) },
      'sep',
      { label: 'Reveal in Finder', hint: '⌥⌘R', run: () => reveal(path) },
      'sep',
      { label: 'Copy Path', hint: '⌥⌘C', run: () => copyPath(path, false) },
      { label: 'Copy Relative Path', hint: '⌥⇧⌘C', run: () => copyPath(path, true) },
    ];
    if (row && !row.dir && useStore.getState().repo?.git) items.push('sep', { label: 'Show File History', run: () => showHistory(path) });
    if (row) {
      items.push('sep',
        { label: 'Rename…', hint: '↵', run: () => startRename(path) },
        { label: 'Duplicate', run: () => void duplicate(path) },
        { label: 'Delete', hint: '⌘⌫', run: () => void deleteEntry(path) });
    }
    return items;
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return; // inline input handles its own keys
    const s = useStore.getState();
    const i = sel ? rows.findIndex((r) => r.path === sel) : -1;
    const row = i >= 0 ? rows[i] : null;
    const move = (n: number) => {
      const j = Math.max(0, Math.min(rows.length - 1, n));
      if (rows[j]) { s.setExplorerSel(rows[j].path); ensureVisible(j); }
    };
    const k = e.key;
    let handled = true;
    if (k === 'ArrowDown') move(i + 1);
    else if (k === 'ArrowUp') move(i < 0 ? rows.length - 1 : i - 1);
    else if (k === 'Home') move(0);
    else if (k === 'End') move(rows.length - 1);
    else if (k === 'ArrowRight' && row?.dir) { if (!expanded[row.path]) s.toggleExpanded(row.path); else move(i + 1); }
    else if (k === 'ArrowLeft' && row) {
      if (row.dir && expanded[row.path]) s.toggleExpanded(row.path);
      else { const p = dirname(row.path); if (p) move(rows.findIndex((r) => r.path === p)); }
    }
    else if ((k === 'Enter' || k === 'F2') && row && !e.metaKey) startRename(row.path);
    else if (k === ' ' && row) { if (row.dir) s.toggleExpanded(row.path); else s.openFile(row.path, { preview: true }); }
    else if (k === 'ArrowDown' && e.metaKey && row && !row.dir) s.openFile(row.path, { preview: false });
    else if ((k === 'Backspace' && e.metaKey) || k === 'Delete') { if (row) void deleteEntry(row.path); }
    else if (k === 'ContextMenu' || (k === 'F10' && e.shiftKey)) {
      const r = treeEl.current!.getBoundingClientRect();
      const y = row ? r.top + i * ROW_HEIGHT - treeEl.current!.scrollTop + ROW_HEIGHT : r.top + 8;
      setMenu({ x: r.left + 24, y, row });
    }
    else if (k === 'c' && e.metaKey && e.altKey && row) copyPath(row.path, !!e.shiftKey);
    else if (k === 'r' && e.metaKey && e.altKey && row) reveal(row.path);
    else handled = false;
    if (handled) e.preventDefault();
  };

  const visible: JSX.Element[] = [];
  for (let i = win.start; i < win.end; i++) {
    const r = rows[i];
    visible.push(
      <TreeRow
        key={r.path + (r.dir ? '/' : '')}
        row={r}
        top={i * ROW_HEIGHT}
        isOpen={r.dir && !!expanded[r.path]}
        code={r.dir ? dirMap.get(r.path) : fileMap.get(r.path)}
        selected={sel === r.path}
        edit={r.input ? edit : edit?.kind === 'rename' && edit.path === r.path ? edit : null}
        onMenu={onRowMenu}
        onEndEdit={endEdit}
      />,
    );
  }

  return (
    <div className="view">
      <div className="pane-header view-first" onClick={() => setOpen(!open)}>
        <span className={`twistie${open ? " open" : ""}`}><IconChevronRight /></span>
        <span className="pane-title">{repo?.name}</span>
        <div className="pane-actions" onClick={(e) => e.stopPropagation()}>
          <button className="icon-btn" title="New File… (⌘N)" onClick={() => newEntry('newFile')}><IconNewFile /></button>
          <button className="icon-btn" title="New Folder…" onClick={() => newEntry('newFolder')}><IconNewFolder /></button>
          <button className="icon-btn" title="Refresh Explorer" onClick={() => void useStore.getState().refreshFiles()}><IconRefresh /></button>
          <button className="icon-btn" title="Collapse Folders in Explorer" onClick={() => useStore.setState({ expanded: {} })}><IconCollapseAll /></button>
        </div>
      </div>
      {open && (
        <div
          className="tree scroll"
          role="tree"
          tabIndex={0}
          ref={setTree}
          onKeyDown={onKeyDown}
          onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, row: null }); }}
        >
          <div style={{ height: win.totalHeight, position: 'relative' }}>{visible}</div>
        </div>
      )}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menuItems(menu.row)}
          onClose={() => { setMenu(null); treeEl.current?.focus({ preventScroll: true }); }}
        />
      )}
    </div>
  );
}

/** Inline name input (new file / folder, rename) with Cursor-style validation. */
function NameInput({ edit, initial, onEnd }: { edit: ExplorerEdit; initial: string; onEnd: () => void }) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const error = value === initial && edit.kind === 'rename' ? null : validateName(value, edit);
  useEffect(() => {
    const el = ref.current!;
    el.focus();
    const dot = initial.lastIndexOf('.');
    el.setSelectionRange(0, edit.kind === 'rename' && !edit.dir && dot > 0 ? dot : initial.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const finish = async (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    if (commit && value.trim() && !error && !(edit.kind === 'rename' && value === initial)) {
      onEnd();
      await commitEdit(edit, value);
    } else {
      onEnd();
    }
  };
  return (
    <span className="row-input-wrap">
      <input
        ref={ref}
        className={`row-input${error && value ? ' invalid' : ''}`}
        value={value}
        spellCheck={false}
        onChange={(e) => setValue(e.target.value)}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') { e.preventDefault(); if (!error) void finish(true); }
          else if (e.key === 'Escape') { e.preventDefault(); void finish(false); }
        }}
        onBlur={() => void finish(true)}
      />
      {error && value && <span className="row-input-error">{error}</span>}
    </span>
  );
}

interface RowProps {
  row: Row; top: number; isOpen: boolean; code: ChangeCode | undefined; selected: boolean;
  edit: ExplorerEdit | null;
  onMenu: (e: React.MouseEvent, row: Row) => void;
  onEndEdit: () => void;
}

const TreeRow = memo(function TreeRow({ row, top, isOpen, code, selected, edit, onMenu, onEndEdit }: RowProps) {
  const { toggleExpanded, openFile, setExplorerSel } = useStore.getState();
  const pad = padFor(row.depth);
  // One indent guide per ancestor level (previously drawn once per expanded folder's children).
  const guides: JSX.Element[] = [];
  for (let k = 0; k < row.depth; k++) {
    guides.push(<span key={k} className="indent-guide" style={{ left: padFor(k) + 8 }} />);
  }
  const color = code ? { color: gitColorVar(code) } : undefined;
  const pos = { position: 'absolute' as const, top, left: 0, right: 0 };
  if (row.input) {
    return (
      <div className="row editing" style={{ ...pos, paddingLeft: row.dir ? pad : pad + 16 }}>
        {guides}
        {row.dir ? <span className="twistie"><IconChevronRight /></span> : <FileIcon name="" />}
        {edit && <NameInput edit={edit} initial="" onEnd={onEndEdit} />}
      </div>
    );
  }
  const label = edit
    ? <NameInput edit={edit} initial={row.name} onEnd={onEndEdit} />
    : null;
  if (row.dir) {
    return (
      <div
        className={`row${selected ? ' selected' : ''}${edit ? ' editing' : ''}${row.ignored ? ' ignored' : ''}`}
        style={{ ...pos, paddingLeft: pad }}
        onClick={() => { setExplorerSel(row.path); toggleExpanded(row.path); }}
        onContextMenu={(e) => onMenu(e, row)}
        title={row.path}
      >
        {guides}
        <span className={`twistie${isOpen ? " open" : ""}`}><IconChevronRight /></span>
        {label ?? <span className="row-label" style={color}>{row.name}</span>}
        {!label && code && <span className="deco-dot" style={color}>●</span>}
      </div>
    );
  }
  return (
    <div
      className={`row${selected ? ' selected' : ''}${edit ? ' editing' : ''}${row.ignored ? ' ignored' : ''}`}
      style={{ ...pos, paddingLeft: pad + 16 }}
      title={row.path}
      onClick={() => { setExplorerSel(row.path); openFile(row.path, { preview: true }); }}
      onDoubleClick={() => openFile(row.path, { preview: false })}
      onContextMenu={(e) => onMenu(e, row)}
    >
      {guides}
      <FileIcon name={edit ? '' : row.name} />
      {label ?? <span className={`row-label${code === 'D' ? ' strike' : ''}`} style={color}>{row.name}</span>}
      {!label && code && <span className="deco" style={color}>{code}</span>}
    </div>
  );
});
