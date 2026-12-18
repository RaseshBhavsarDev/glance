import { create } from 'zustand';
import { setSettings } from './settings';
import {
  api, ignore, setErrorHandler,
  type Change, type DiffSides, type ReadResult, type RecentRepo, type RepoInfo,
  type LineStat, type Ignored, type DirListing, type SearchOpts, type SearchResult, type StashEntry, type Status,
  type CommitInfo,
} from './ipc';
import {
  clearBuffers, dropBuf, getBuf, isBufDirty, isPathDirty, renameBufs, syncBuf, tabStates,
} from './editor/buffers';

export type SidebarView = 'explorer' | 'search' | 'scm' | 'history';
export type DiffMode = 'split' | 'unified';

export interface Tab {
  id: string;
  kind: 'file' | 'diff' | 'compare' | 'stash' | 'commit'; // commit (1.0): one file of a commit, read-only; compare (M10): file on disk vs unsaved buffer, read-only; stash (M15): View Stash
  path: string;
  staged: boolean;
  origPath: string | null;
  preview: boolean;
  // Heavy content: only kept for the MAX_LOADED most-recently-viewed tabs (see tabLoaders/evictedFields).
  content: ReadResult | null;   // file tabs
  diff: DiffSides | null;       // diff tabs
  error: string | null;
  loaded: boolean;              // heavy content present (false after eviction → re-read on activate)
  stale: boolean;               // content is loaded but out of date → re-read on activate
  version: number;              // bumps whenever content is (re)loaded
  // Lightweight view metadata (survives eviction).
  scrollTop: number;
  scrollLeft: number;
  selection: { anchor: number; head: number } | null;
  /** Scroll to a line. M20: `col`/`len` select the name there, `flash` highlights the line briefly. */
  reveal: { line: number; col?: number; len?: number; flash?: boolean; nonce: number } | null;
  mdMode?: MdMode;              // Markdown tabs only (M8); undefined = 'source'
  dirty: boolean;               // M10: the tab's buffer has unsaved changes (never evicted while true)
  stash?: StashEntry;           // M15 stash tabs: which stash (path is `stash:<sha>`)
  stashFiles?: Change[] | null; // M15 stash tabs: its files (heavy, evicted like content)
  commit?: CommitInfo;          // 1.0 commit tabs: which commit (first parent ↔ commit)
}

/** Tabs whose text can be edited and saved: file tabs and working-tree (unstaged) diff tabs. */
export const isEditableTab = (t: Tab) => t.kind === 'file' || (t.kind === 'diff' && !t.staged);

/** Disk changed under a buffer: on save (`save`) or seen live while dirty (`disk`). */
export interface Conflict { kind: 'save' | 'disk'; diskHash?: string | null }

/** Explorer inline input (new file/folder in `dir`, or rename of `path`). */
export type ExplorerEdit =
  | { kind: 'newFile' | 'newFolder'; dir: string }
  | { kind: 'rename'; path: string; dir: boolean };

/** Markdown preview mode of a tab: source only, rendered in place, or source + preview side by side. */
export type MdMode = 'source' | 'preview' | 'split';
export const isMarkdownPath = (p: string) => /\.(md|mdx|markdown)$/i.test(p);

/** Max number of tabs (most recently viewed) whose content is kept in memory. */
export const MAX_LOADED = 5;

/**
 * Per-kind content loaders. A loader returns the heavy fields for a tab; they are dropped again
 * (reset to `evictedFields`) when the tab falls out of the LRU. Kinds without an entry load the
 * file text into `content`. New kinds with extra heavy fields should add them to `evictedFields`.
 */
export type TabLoader = (t: Tab) => Promise<Partial<Tab>>;
export const tabLoaders: Partial<Record<string, TabLoader>> = {
  file: async (t) => ({ content: await api.readFile(t.path) }),
  diff: async (t) => ({ diff: await api.diffSides(t.path, t.staged, t.origPath) }),
  stash: async (t) => ({ stashFiles: await api.stashShow(t.stash!.sha) }),
  commit: async (t) => ({ diff: await api.commitDiffSides(t.commit!.sha, t.path, t.origPath) }),
  compare: async (t) => ({
    diff: {
      original: await api.readFile(t.path),
      modified: { kind: 'text', content: getBuf(t.path)?.doc.toString() ?? '', hash: '' },
    },
  }),
};
const defaultLoader: TabLoader = async (t) => ({ content: await api.readFile(t.path) });
export const evictedFields: Partial<Tab> = { content: null, diff: null, stashFiles: null, error: null, loaded: false, stale: false };

export interface ToastAction { label: string; run: () => void }
export interface Toast { id: number; message: string; kind: 'error' | 'info' | 'success'; action?: ToastAction }

export interface DialogButton { id: string; label: string; primary?: boolean; danger?: boolean }
export interface Dialog {
  title: string;
  detail?: string;
  buttons: DialogButton[];
  resolve: (id: string | null) => void;
}

export interface SearchState {
  query: string;
  opts: SearchOpts;
  result: SearchResult | null;
  loading: boolean;
  collapsed: Record<string, boolean>;
}

export const ls = {
  get(key: string): string | null {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key: string, value: string) {
    try { localStorage.setItem(key, value); } catch { /* ignore */ }
  },
};

export function basename(p: string) { const i = p.lastIndexOf('/'); return i < 0 ? p : p.slice(i + 1); }
export function dirname(p: string) { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); }

export function tabTitle(t: Tab) {
  const n = basename(t.path);
  if (t.kind === 'compare') return `${n} (On Disk ↔ Yours)`;
  if (t.kind === 'commit') return `${n} (${t.commit?.short ?? ''})`;
  if (t.kind === 'stash') {
    const m = /^(?:WIP on|On) ([^:]*): (.*)$/s.exec(t.stash?.message ?? '');
    return m ? `Stash (${m[1]}): ${m[2]}` : `Stash: ${t.stash?.message ?? ''}`;
  }
  return t.kind === 'diff' ? `${n} (${t.staged ? 'Index' : 'Working Tree'})` : n;
}

interface State {
  repo: RepoInfo | null;
  recents: RecentRepo[];
  files: string[];
  /** Git-ignored files and wholly ignored folders, shown dimmed in Files only. */
  ignored: Ignored;
  /** Listings of expanded folders inside ignored folders (loaded on expand). */
  lazyDirs: Record<string, DirListing>;
  loadDir(path: string): Promise<void>;
  status: Status | null;

  sidebarView: SidebarView;
  sidebarVisible: boolean;
  sidebarWidth: number;
  expanded: Record<string, boolean>;

  tabs: Tab[];
  activeId: string | null;

  overlay: null | 'quickOpen' | 'branch';
  toasts: Toast[];
  dialog: Dialog | null;
  diffMode: DiffMode;
  cursor: { line: number; col: number } | null;
  syncing: boolean;
  commitMessage: string;
  search: SearchState;

  // M10
  readOnly: boolean;
  autoSave: boolean;
  conflicts: Record<string, Conflict>;
  // M14
  inlineBlame: boolean;
  /** Short blame of the cursor's line for the editor footer ("Rasesh, 2 days ago"). */
  blameText: string | null;
  /** M19: large file viewer's footer text ("Ln 1–40 of 2,847,317 · 524.6 MB"), null otherwise. */
  bigInfo: string | null;
  /** M18: conflict blocks per open file path (from the editor). */
  mergeCounts: Record<string, number>;
  explorerSel: string | null;
  explorerEdit: ExplorerEdit | null;
  extraDirs: string[];          // folders created this session that hold no files yet

  // M12 Review Desk
  /** Line counts keyed `i:<path>` (staged) / `w:<path>` (working tree). */
  lineStats: Record<string, LineStat>;
  /** When the watcher last saw each worktree path change (ms). Session-only. */
  changedAt: Record<string, number>;
  /** Why live updates (file watcher) are paused, or null while they run. Only this shows in the UI. */
  watchPaused: string | null;

  // actions
  toast(message: string, kind?: Toast['kind'], action?: ToastAction): void;
  dismissToast(id: number): void;
  ask(d: Omit<Dialog, 'resolve'>): Promise<string | null>;

  loadRecents(): Promise<void>;
  openFolder(): Promise<void>;
  openRepo(path: string): Promise<void>;
  refreshStatus(): Promise<void>;
  refreshFiles(): Promise<void>;

  openFile(path: string, opts?: { preview?: boolean; line?: number; col?: number; len?: number; flash?: boolean }): void;
  openDiff(change: Change, staged: boolean, preview?: boolean): void;
  /** M15: View Stash (read-only tab with every file of the stash). */
  openStash(entry: StashEntry): void;
  /** 1.0 History: one file of a commit as a read-only diff tab. */
  openCommitFile(commit: CommitInfo, change: Change, preview?: boolean): void;
  loadTab(id: string): Promise<void>;
  reloadTabs(paths: string[], gitChanged: boolean): void;
  closeTab(id?: string | null): void;
  setActive(id: string): void;
  pinTab(id: string): void;
  cycleTab(dir: 1 | -1): void;
  saveScroll(id: string, top: number, left: number, selection?: Tab['selection']): void;
  setMdMode(id: string, mode: MdMode): void;

  showView(v: SidebarView): void;
  activityClick(v: SidebarView): void;
  toggleSidebar(): void;
  setSidebarWidth(w: number): void;
  toggleExpanded(dir: string): void;

  setOverlay(o: State['overlay']): void;
  toggleDiffMode(): void;
  setCursor(c: State['cursor']): void;
  setCommitMessage(m: string): void;
  setSearch(p: Partial<SearchState>): void;

  sync(): Promise<void>;
  pull(): Promise<void>;
  push(): Promise<void>;
  markChanged(paths: string[]): void;
  retryWatch(): Promise<void>;
  initGit(): Promise<void>;
  switchBranch(name: string): Promise<void>;

  // M10
  toggleReadOnly(): void;
  toggleAutoSave(): void;
  toggleInlineBlame(): void;
  setBlameText(t: string | null): void;
  setMergeCount(path: string, n: number): void;
  markDirty(path: string, dirty: boolean): void;
  setConflict(path: string, c: Conflict | null): void;
  checkDisk(path: string): Promise<void>;
  openCompare(path: string): void;
  renameInTabs(from: string, to: string): void;
  closeTabsUnder(path: string): void;
  setExplorerSel(p: string | null): void;
  setExplorerEdit(e: ExplorerEdit | null): void;
  addExtraDir(p: string): void;
}

let toastSeq = 1;
let statusSeq = 0;
let revealSeq = 1;
/** Tab ids whose content is kept, most recently viewed first (length ≤ MAX_LOADED). */
let lru: string[] = [];
/** Per-tab load sequence, to drop out-of-order / superseded loads. */
const loadSeq = new Map<string, number>();

const NO_IGNORED: Ignored = { files: [], dirs: [] };

function sameStrings(a: string[], b: string[]) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
function sameJson(a: unknown, b: unknown) {
  return a === b || (a != null && b != null && JSON.stringify(a) === JSON.stringify(b));
}

function newTab(kind: Tab['kind'], path: string, staged: boolean, origPath: string | null, preview: boolean): Tab {
  const t: Tab = {
    id: kind === 'file' ? `file:${path}` : kind === 'compare' ? `compare:${path}` : `diff:${staged ? 'i' : 'w'}:${path}`,
    kind, path, staged, origPath, preview,
    content: null, diff: null, error: null, loaded: false, stale: false, version: 0,
    scrollTop: 0, scrollLeft: 0, selection: null, reveal: null, dirty: false,
  };
  if (isEditableTab(t) && isPathDirty(path)) { t.dirty = true; t.preview = false; }
  return t;
}

const initialDiffMode: DiffMode = ls.get('glance.diffMode') === 'unified' ? 'unified' : 'split';
const initialWidth = Number(ls.get('glance.sidebarWidth')) || 264;

/** Drop the buffer of `path` once no loaded editable tab uses it any more. */
function releaseBuf(tabs: Tab[], path: string) {
  if (!tabs.some((t) => t.path === path && t.loaded && isEditableTab(t))) dropBuf(path);
}

export const useStore = create<State>()((set, get) => {
  /** Insert or replace (preview) a tab and activate it. Returns true if it was new. */
  const placeTab = (tab: Tab): boolean => {
    const { tabs, activeId } = get();
    const existing = tabs.find((t) => t.id === tab.id);
    if (existing) {
      activate(tab.id, {
        tabs: tab.preview ? tabs : tabs.map((t) => (t.id === tab.id ? { ...t, preview: false } : t)),
      });
      return false;
    }
    const next = tabs.slice();
    const previewIdx = tab.preview ? next.findIndex((t) => t.preview) : -1;
    if (previewIdx >= 0) {
      const old = next[previewIdx];
      forget(old.id);
      next[previewIdx] = tab;
      releaseBuf(next, old.path);
    } else {
      const ai = next.findIndex((t) => t.id === activeId);
      next.splice(ai < 0 ? next.length : ai + 1, 0, tab);
    }
    activate(tab.id, { tabs: next });
    return true;
  };

  /** Drop all module-level bookkeeping for a tab that is gone. */
  const forget = (id: string) => {
    lru = lru.filter((x) => x !== id);
    loadSeq.delete(id);
    tabStates.delete(id);
  };

  /**
   * Make `id` the active tab: bump it in the LRU, evict content of tabs that fell out of it,
   * and (re)load the tab if it has no content or is stale.
   */
  const activate = (id: string, extra: Partial<State> = {}) => {
    lru = [id, ...lru.filter((x) => x !== id)].slice(0, MAX_LOADED);
    const keep = new Set(lru);
    let tabs = extra.tabs ?? get().tabs;
    let changed = false;
    const released: string[] = [];
    const evicted = tabs.map((t) => {
      // Tabs with unsaved changes are never evicted.
      if (keep.has(t.id) || t.dirty || (!t.loaded && t.content == null && t.diff == null)) return t;
      changed = true;
      tabStates.delete(t.id);
      released.push(t.path);
      return { ...t, ...evictedFields };
    });
    if (changed) {
      tabs = evicted;
      for (const p of released) releaseBuf(tabs, p);
    }
    set({ ...extra, tabs, activeId: id });
    const t = tabs.find((x) => x.id === id);
    if (t && (!t.loaded || t.stale)) void get().loadTab(id);
  };

  const patchTab = (id: string, p: Partial<Tab>) =>
    set({ tabs: get().tabs.map((t) => (t.id === id ? { ...t, ...p } : t)) });

  return {
    repo: null,
    recents: [],
    files: [],
    ignored: NO_IGNORED,
    lazyDirs: {},
    status: null,
    sidebarView: 'explorer',
    sidebarVisible: true,
    sidebarWidth: initialWidth,
    expanded: {},
    tabs: [],
    activeId: null,
    overlay: null,
    toasts: [],
    dialog: null,
    diffMode: initialDiffMode,
    cursor: null,
    syncing: false,
    commitMessage: '',
    search: {
      query: '',
      opts: { caseSensitive: false, regex: false, wholeWord: false },
      result: null, loading: false, collapsed: {},
    },
    readOnly: ls.get('glance.readOnly') === '1',
    autoSave: ls.get('glance.autoSave') === '1',
    inlineBlame: ls.get('glance.inlineBlame') !== '0',
    blameText: null,
    bigInfo: null,
    mergeCounts: {},
    conflicts: {},
    explorerSel: null,
    explorerEdit: null,
    extraDirs: [],
    lineStats: {},
    changedAt: {},
    watchPaused: null,

    toast(message, kind = 'error', action) {
      const id = toastSeq++;
      set({ toasts: [...get().toasts, { id, message, kind, action }].slice(-4) });
      setTimeout(() => get().dismissToast(id), 6000);
    },
    dismissToast(id) { set({ toasts: get().toasts.filter((t) => t.id !== id) }); },
    ask(d) {
      return new Promise((resolve) => {
        set({
          dialog: {
            ...d,
            resolve: (id) => { set({ dialog: null }); resolve(id); },
          },
        });
      });
    },

    async loadRecents() {
      try { set({ recents: await api.recentRepos() }); } catch { /* toasted */ }
    },
    async openFolder() {
      try {
        const p = await api.pickFolder();
        if (p) await get().openRepo(p);
      } catch { /* toasted */ }
    },
    async openRepo(path) {
      try {
        const repo = await api.openRepo(path);
        lru = [];
        loadSeq.clear();
        clearBuffers();
        set({
          conflicts: {}, explorerSel: null, explorerEdit: null, extraDirs: [],
          repo, files: [], ignored: NO_IGNORED, lazyDirs: {}, status: null, tabs: [], activeId: null, expanded: {},
          cursor: null, commitMessage: '', mergeCounts: {}, overlay: null, lineStats: {}, changedAt: {}, watchPaused: null,
          search: { ...get().search, result: null, collapsed: {} },
        });
        await Promise.all([get().refreshFiles(), get().refreshStatus()]);
        const paused = await api.watchStatus().catch(() => null);
        if (get().repo?.root === repo.root) set({ watchPaused: paused });
      } catch { /* toasted */ }
    },
    async retryWatch() {
      try {
        await api.restartWatcher();
        set({ watchPaused: null });
        // Catch up on anything that changed while paused.
        await Promise.all([get().refreshFiles(), get().refreshStatus()]);
        get().reloadTabs(get().tabs.map((t) => t.path), true);
        get().toast('Live updates are back on', 'info');
      } catch { /* toasted */ }
    },
    async refreshStatus() {
      const repo = get().repo;
      if (!repo) return;
      if (!repo.git) {
        if (get().status || Object.keys(get().lineStats).length) set({ status: null, lineStats: {} });
        return;
      }
      const seq = ++statusSeq;
      try {
        const status = await api.status();
        // Keep the old object when nothing changed so derived data (decorations) stays memoized.
        if (seq === statusSeq && !sameJson(status, get().status)) set({ status });
      } catch { /* toasted */ }
      // Line counts are decoration only: fetched quietly, never toast.
      try {
        const list = await api.lineStats();
        if (seq !== statusSeq) return;
        const m: Record<string, LineStat> = {};
        for (const l of list) m[`${l.staged ? 'i' : 'w'}:${l.path}`] = l;
        if (!sameJson(m, get().lineStats)) set({ lineStats: m });
      } catch { /* older backend or transient error: no counts */ }
    },
    async refreshFiles() {
      if (!get().repo) return;
      try {
        const [files, ignored] = await Promise.all([
          api.listFiles(),
          api.listIgnored().catch(() => NO_IGNORED), // older backend: just don't show them
        ]);
        files.sort();
        ignored.files.sort();
        ignored.dirs.sort();
        // Keep the old array when unchanged (avoids rebuilding tree/quick-open data and a 2nd copy).
        if (!sameStrings(files, get().files)) set({ files });
        const old = get().ignored;
        if (!sameStrings(ignored.files, old.files) || !sameStrings(ignored.dirs, old.dirs)) set({ ignored });
        // Re-list the ignored folders that are open, so changes inside them show up too.
        const lazy = get().lazyDirs;
        const keep = Object.keys(lazy).filter((d) => get().expanded[d]);
        const next: Record<string, DirListing> = {};
        await Promise.all(keep.map(async (d) => { try { next[d] = await api.listDir(d); } catch { /* gone */ } }));
        if (!sameJson(next, lazy)) set({ lazyDirs: next });
      } catch { /* toasted */ }
    },
    async loadDir(path) {
      try {
        const l = await api.listDir(path);
        set({ lazyDirs: { ...get().lazyDirs, [path]: l } });
      } catch {
        set({ lazyDirs: { ...get().lazyDirs, [path]: { dirs: [], files: [] } } });
      }
    },

    openFile(path, opts = {}) {
      const preview = opts.preview ?? true;
      const tab = newTab('file', path, false, null, preview);
      placeTab(tab); // activates and loads if needed
      if (opts.line != null) {
        patchTab(tab.id, { reveal: { line: opts.line, col: opts.col, len: opts.len, flash: opts.flash, nonce: revealSeq++ } });
      }
    },
    openDiff(change, staged, preview = true) {
      // M18: a conflicted file opens as the file itself, with the conflict actions (like VS Code).
      if (change.code === '!') { get().openFile(change.path, { preview }); return; }
      placeTab(newTab('diff', change.path, staged, change.origPath, preview));
    },
    openStash(entry) {
      const t = newTab('stash', `stash:${entry.sha}`, false, null, false);
      placeTab({ ...t, id: t.path, stash: entry });
    },
    openCommitFile(commit, change, preview = true) {
      const t = newTab('commit', change.path, false, change.origPath, preview);
      placeTab({ ...t, id: `commit:${commit.sha}:${change.path}`, commit });
    },
    async loadTab(id) {
      const tab = get().tabs.find((t) => t.id === id);
      if (!tab) return;
      const seq = (loadSeq.get(id) ?? 0) + 1;
      loadSeq.set(id, seq);
      let patch: Partial<Tab>;
      try {
        patch = { ...(await (tabLoaders[tab.kind] ?? defaultLoader)(tab)), error: null };
      } catch (e) {
        patch = { error: typeof e === 'string' ? e : 'Failed to load' };
      }
      // Superseded, closed, or evicted while loading → drop the result.
      if (loadSeq.get(id) !== seq || !lru.includes(id)) return;
      const cur = get().tabs.find((t) => t.id === id);
      if (!cur) return;
      if (isEditableTab(cur)) {
        const r = cur.kind === 'file' ? patch.content : patch.diff?.modified;
        if (r && r.kind === 'text') {
          const b = syncBuf(cur.path, r.content, r.hash);
          if (isBufDirty(b) && b.savedHash !== r.hash && !get().conflicts[cur.path]) {
            get().setConflict(cur.path, { kind: 'disk', diskHash: r.hash });
          }
        }
      }
      patchTab(id, { ...patch, loaded: true, stale: false, version: cur.version + 1 });
    },
    reloadTabs(paths, gitChanged) {
      // Only the visible tab is re-read now; other loaded tabs are marked stale and re-read when
      // activated. Evicted tabs have nothing to refresh (they load fresh on activation).
      const set_ = new Set(paths);
      const { tabs, activeId } = get();
      const staleIds = new Set<string>();
      const dirtyHits = new Set<string>();
      for (const t of tabs) {
        const hit = set_.has(t.path) || (t.origPath != null && set_.has(t.origPath));
        if (!hit && !(t.kind === 'diff' && gitChanged)) continue;
        // Unsaved edits are never replaced by a reload: check the disk and show the bar instead.
        if (t.dirty) { if (set_.has(t.path)) dirtyHits.add(t.path); continue; }
        if (t.id === activeId) void get().loadTab(t.id);
        else if (t.loaded && !t.stale) staleIds.add(t.id);
      }
      if (staleIds.size) {
        set({ tabs: get().tabs.map((t) => (staleIds.has(t.id) ? { ...t, stale: true } : t)) });
      }
      for (const p of dirtyHits) void get().checkDisk(p);
    },
    closeTab(id) {
      const { tabs, activeId } = get();
      const target = id ?? activeId;
      const idx = tabs.findIndex((t) => t.id === target);
      if (idx < 0) return;
      const next = tabs.filter((t) => t.id !== target);
      forget(target!);
      releaseBuf(next, tabs[idx].path);
      if (!next.some((t) => t.path === tabs[idx].path && isEditableTab(t))) get().setConflict(tabs[idx].path, null);
      let nextActive = activeId;
      if (target === activeId) {
        const n = next[idx] ?? next[idx - 1];
        nextActive = n ? n.id : null;
      }
      if (nextActive && nextActive !== activeId) activate(nextActive, { tabs: next });
      else set({ tabs: next, activeId: nextActive, cursor: nextActive ? get().cursor : null });
    },
    setActive(id) { if (id !== get().activeId) activate(id); },
    pinTab(id) { patchTab(id, { preview: false }); },
    cycleTab(dir) {
      const { tabs, activeId } = get();
      if (!tabs.length) return;
      const i = tabs.findIndex((t) => t.id === activeId);
      const n = (i + dir + tabs.length) % tabs.length;
      if (tabs[n].id !== activeId) activate(tabs[n].id);
    },
    saveScroll(id, top, left, selection) {
      const t = get().tabs.find((x) => x.id === id);
      if (!t) return;
      const p: Partial<Tab> = {};
      if (t.scrollTop !== top || t.scrollLeft !== left) { p.scrollTop = top; p.scrollLeft = left; }
      if (selection !== undefined
        && (selection?.anchor !== t.selection?.anchor || selection?.head !== t.selection?.head)) {
        p.selection = selection;
      }
      if (Object.keys(p).length) patchTab(id, p);
    },
    setMdMode(id, mode) { patchTab(id, { mdMode: mode }); },

    showView(v) { set({ sidebarView: v, sidebarVisible: true }); },
    activityClick(v) {
      const { sidebarView, sidebarVisible } = get();
      if (sidebarView === v && sidebarVisible) set({ sidebarVisible: false });
      else set({ sidebarView: v, sidebarVisible: true });
    },
    toggleSidebar() { set({ sidebarVisible: !get().sidebarVisible }); },
    setSidebarWidth(w) {
      const width = Math.max(170, Math.min(800, Math.round(w)));
      set({ sidebarWidth: width });
      ls.set('glance.sidebarWidth', String(width));
    },
    toggleExpanded(dir) {
      const e = { ...get().expanded };
      if (e[dir]) delete e[dir]; else e[dir] = true;
      set({ expanded: e });
    },

    setOverlay(o) { set({ overlay: o }); },
    toggleDiffMode() {
      const m: DiffMode = get().diffMode === 'split' ? 'unified' : 'split';
      ls.set('glance.diffMode', m);
      set({ diffMode: m });
    },
    setCursor(c) {
      const cur = get().cursor;
      if (cur && c && cur.line === c.line && cur.col === c.col) return;
      set({ cursor: c });
    },
    setCommitMessage(m) { set({ commitMessage: m }); },
    setSearch(p) { set({ search: { ...get().search, ...p } }); },

    async sync() {
      const s = get().status;
      if (!s || get().syncing) return;
      set({ syncing: true });
      try {
        const out = s.behind > 0 ? await api.pull() : await api.push();
        if (out && out.trim()) get().toast(out.trim().split('\n').slice(-3).join('\n'), 'info');
      } catch { /* toasted */ }
      set({ syncing: false });
      void get().refreshStatus();
    },
    async pull() {
      if (!get().status || get().syncing) return;
      set({ syncing: true });
      try {
        const out = await api.pull();
        get().toast(out && out.trim() ? out.trim().split('\n').slice(-3).join('\n') : 'Already up to date.', 'info');
      } catch { /* toasted */ }
      set({ syncing: false });
      void get().refreshStatus();
    },
    async push() {
      const st = get().status;
      if (!st || get().syncing) return;
      set({ syncing: true });
      try {
        await api.push();
        const n = st.ahead;
        const where = st.upstream ?? 'origin';
        get().toast(!st.upstream ? `Published ${st.branch ?? 'branch'} to origin` : n > 0 ? `Pushed ${n} commit${n === 1 ? '' : 's'} to ${where}` : 'Nothing to push.', n > 0 || !st.upstream ? 'success' : 'info');
      } catch { /* toasted */ }
      set({ syncing: false });
      void get().refreshStatus();
    },
    async initGit() {
      const repo = get().repo;
      if (!repo || repo.git) return;
      const r = await get().ask({
        title: `Initialize a Git repository in ${repo.name}?`,
        detail: 'Runs “git init” here. It adds a hidden .git folder; your files are not changed or committed.',
        buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Initialize Git', primary: true }],
      });
      if (r !== 'ok') return;
      try {
        await api.initRepo();
        set({ repo: { ...repo, git: true } });
        await Promise.all([get().refreshStatus(), get().refreshFiles()]);
        get().toast(`Initialized a Git repository in ${repo.name}`, 'success');
      } catch { /* toasted */ }
    },
    markChanged(paths) {
      const now = Date.now();
      const next = { ...get().changedAt };
      let hit = false;
      for (const p of paths) {
        if (!p || p === '.git' || p.startsWith('.git/')) continue;
        next[p] = now;
        hit = true;
      }
      if (hit) set({ changedAt: next });
    },
    async switchBranch(name) {
      try {
        await api.switchBranch(name);
        set({ overlay: null });
        await Promise.all([get().refreshStatus(), get().refreshFiles()]);
        get().reloadTabs(get().tabs.map((t) => t.path), true);
      } catch { /* toasted */ }
    },

    toggleReadOnly() {
      const v = !get().readOnly;
      ls.set('glance.readOnly', v ? '1' : '0');
      set({ readOnly: v });
    },
    toggleInlineBlame() {
      const v = !get().inlineBlame;
      void setSettings({ lineHistory: v }).catch(() => {});
      set({ inlineBlame: v, ...(v ? {} : { blameText: null }) });
    },
    setBlameText(t) { if (get().blameText !== t) set({ blameText: t }); },
    setMergeCount(path, n) {
      const cur = get().mergeCounts;
      if ((cur[path] ?? 0) === n) return;
      set({ mergeCounts: { ...cur, [path]: n } });
    },
    toggleAutoSave() {
      const v = !get().autoSave;
      void setSettings({ autoSave: v }).catch(() => {});
      set({ autoSave: v });
    },
    markDirty(path, dirty) {
      const { tabs } = get();
      if (!tabs.some((t) => t.path === path && isEditableTab(t) && t.dirty !== dirty)) return;
      set({
        tabs: tabs.map((t) => (t.path === path && isEditableTab(t)
          ? { ...t, dirty, preview: dirty ? false : t.preview } // editing pins a preview tab
          : t)),
      });
    },
    setConflict(path, c) {
      const cur = get().conflicts;
      if (!c && !cur[path]) return;
      const next = { ...cur };
      if (c) next[path] = c; else delete next[path];
      set({ conflicts: next });
    },
    async checkDisk(path) {
      const b = getBuf(path);
      if (!b) return;
      let r: ReadResult;
      try { r = await api.readFile(path); } catch { return; }
      const h = r.kind === 'text' ? r.hash : null;
      const cur = getBuf(path);
      if (!cur || h === cur.savedHash) return;
      if (!isBufDirty(cur)) { get().reloadTabs([path], false); return; }
      const c = get().conflicts[path];
      if (!c || c.diskHash !== h) get().setConflict(path, { kind: 'disk', diskHash: h });
    },
    openCompare(path) {
      const id = `compare:${path}`;
      const exists = get().tabs.some((t) => t.id === id);
      placeTab(newTab('compare', path, false, null, false));
      if (exists) void get().loadTab(id); // refresh with the current buffer and disk
    },
    renameInTabs(from, to) {
      const under = (p: string) => p === from || p.startsWith(`${from}/`);
      const map = (p: string) => to + p.slice(from.length);
      renameBufs(from, to);
      const { tabs, activeId, conflicts } = get();
      let nextActive = activeId;
      const next: Tab[] = [];
      for (const t of tabs) {
        if (!under(t.path)) { next.push(t); continue; }
        if (t.kind !== 'file') { // git diffs/compares of the old path no longer apply
          forget(t.id);
          if (t.id === activeId) nextActive = null;
          continue;
        }
        const np = map(t.path);
        const nid = `file:${np}`;
        const st = tabStates.get(t.id);
        tabStates.delete(t.id);
        if (st) tabStates.set(nid, st);
        lru = lru.map((x) => (x === t.id ? nid : x));
        loadSeq.delete(t.id);
        if (t.id === activeId) nextActive = nid;
        next.push({ ...t, id: nid, path: np });
      }
      const nc: Record<string, Conflict> = {};
      for (const [p, c] of Object.entries(conflicts)) nc[under(p) ? map(p) : p] = c;
      if (nextActive == null && next.length) nextActive = next[0].id;
      set({ tabs: next, activeId: nextActive, conflicts: nc });
      if (nextActive && nextActive !== activeId) activate(nextActive);
    },
    closeTabsUnder(path) {
      for (const t of get().tabs) {
        if (t.path === path || t.path.startsWith(`${path}/`)) get().closeTab(t.id);
      }
      for (const p of Object.keys(get().conflicts)) {
        if (p === path || p.startsWith(`${path}/`)) { dropBuf(p); get().setConflict(p, null); }
      }
    },
    setExplorerSel(p) { if (p !== get().explorerSel) set({ explorerSel: p }); },
    setExplorerEdit(e) { set({ explorerEdit: e }); },
    addExtraDir(p) { if (!get().extraDirs.includes(p)) set({ extraDirs: [...get().extraDirs, p] }); },
  };
});

setErrorHandler((msg) => useStore.getState().toast(msg, 'error'));
export { ignore };
