import { Suspense, lazy, useEffect, useRef } from 'react';
import { useStore, tabTitle, basename, dirname, type Tab } from '../store';
import { api, ignore } from '../ipc';
import { CodeView } from '../editor/CodeView';
import { runDiffNav } from '../keybindings';
import { useDiffCounter } from '../editor/diffCounter';
import {
  FileIcon, IconArrowDown, IconArrowUp, IconChevronRight, IconClose, IconGoToFile, IconInline, IconLinkExternal, IconLock, IconSplit,
  IconUnlock,
} from '../icons';
import { keepMine, loadTheirs, overwrite, requestCloseTab, toggleAutoSave } from '../editing';
import { CODE_TITLE, gitColorVar, statusMap } from '../views/git';
import { agoShort, isLive, useNow } from '../live';
import { MdActions, withMarkdown } from '../editor/markdownMode';
import { fileIconDef } from '../fileIcons';
import { languageName } from '../editor/languages';
import { activeEditor, viewPaths } from '../editor/buffers';
import { acceptAll, gotoConflict } from '../editor/mergeConflicts';
import { saveAndStage } from '../views/merge';
import { useStashUi } from '../views/stash';
import { showHistory } from '../views/historyState';
import { ArtNoFile } from '../views/EmptyArt';

/** Shortcuts shown when no file is open (1.0 empty state). */
const EMPTY_KEYS: [string, string[]][] = [
  ['Go to file', ['⌘', 'P']], ['Search', ['⌘', '⇧', 'F']],
  ['Changes', ['⌃', '⇧', 'G']], ['Terminal', ['⌃', '`']],
  ['New file', ['⌘', 'N']], ['Toggle sidebar', ['⌘', 'B']],
];

// The merge view is only needed once a diff is opened; keep it out of the startup bundle.
const DiffView = lazy(() => import('../editor/DiffView').then((m) => ({ default: m.DiffView })));
// M15 View Stash tab (header + every file's diff); also lazy.
const StashView = lazy(() => import('../editor/StashView').then((m) => ({ default: m.StashView })));

/** 1.0: tab right-click menu (rendered by the shared menu overlay in overlays/StashUi). */
function openTabMenu(x: number, y: number, tab: Tab) {
  const git = !!useStore.getState().repo?.git;
  useStashUi.getState().set({ menu: { x, y, items: [
    { label: 'Close', hint: '⌘W', run: () => void requestCloseTab(tab.id) },
    'sep',
    { label: 'Show File History', run: () => showHistory(tab.path), disabled: !git || tab.kind === 'stash' },
  ] } });
}

/** 1.0: small file-type label ("TS", "RS"…) in front of the tab name; a glyph when the type has no label. */
function TabType({ path }: { path: string }) {
  const d = fileIconDef(path);
  if (!d.t) return <FileIcon name={path} />;
  return <span className="tab-ft" style={{ color: d.c }} aria-hidden="true">{d.t}</span>;
}

function TabItem({ tab, active }: { tab: Tab; active: boolean }) {
  const { setActive, pinTab } = useStore.getState();
  const closeTab = (id: string) => void requestCloseTab(id);
  const status = useStore((s) => s.status);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (active) ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [active]);
  const code = tab.kind === 'file' ? statusMap(status).get(tab.path) : undefined;
  return (
    <div
      ref={ref}
      className={`tab${active ? ' active' : ''}${tab.preview ? ' preview' : ''}${tab.dirty ? ' dirty' : ''}`}
      title={tab.path}
      onMouseDown={(e) => { if (e.button === 0) setActive(tab.id); }}
      onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); closeTab(tab.id); } }}
      onDoubleClick={() => pinTab(tab.id)}
      onContextMenu={(e) => { e.preventDefault(); openTabMenu(e.clientX, e.clientY, tab); }}
    >
      <TabType path={tab.path} />
      <span className="tab-label" style={code ? { color: gitColorVar(code) } : undefined}>{tabTitle(tab)}</span>
      <button
        className="tab-close"
        title="Close (⌘W)"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => { e.stopPropagation(); closeTab(tab.id); }}
      >
        {tab.dirty && <span className="tab-dirty" aria-label="Unsaved changes">●</span>}
        <IconClose />
      </button>
    </div>
  );
}

function EditorActions({ tab }: { tab: Tab }) {
  const mode = useStore((s) => s.diffMode);
  const count = useDiffCounter();
  const readOnly = useStore((s) => s.readOnly);
  const status = useStore((s) => s.status);
  const { toggleDiffMode, openFile, openDiff, toggleReadOnly } = useStore.getState();
  const change = tab.kind === 'file'
    ? (status?.unstaged.find((c) => c.path === tab.path) ?? status?.staged.find((c) => c.path === tab.path))
    : undefined;
  const changeStaged = !!change && !status?.unstaged.some((c) => c.path === tab.path);
  // M19: large files open read-only, so there is no Editable toggle for them.
  const large = tab.kind === 'file' && tab.content?.kind === 'tooLarge';
  const editable = (tab.kind === 'file' && !large) || (tab.kind === 'diff' && !tab.staged);
  return (
    <div className="editor-actions">
      {(tab.kind === 'diff' || tab.kind === 'commit') && (
        <>
          <div className="seg diff-seg" role="radiogroup" aria-label="Diff layout">
            <button role="radio" aria-checked={mode === 'unified'} className={mode === 'unified' ? 'on' : ''} onClick={() => { if (mode !== 'unified') toggleDiffMode(); }}><IconInline /> Inline</button>
            <button role="radio" aria-checked={mode === 'split'} className={mode === 'split' ? 'on' : ''} onClick={() => { if (mode !== 'split') toggleDiffMode(); }}><IconSplit /> Split</button>
          </div>
          <span className="diff-tb-sep" aria-hidden="true" />
          <div className="diff-nav" role="group" aria-label="Changes">
            <button className="icon-btn hb-icon" title="Previous Change (⇧F7)" aria-label="Previous Change" onClick={() => runDiffNav('prev')}><IconArrowUp /></button>
            {count && count.total > 0 && (
              <span className="diff-count" aria-live="polite" title="Current change of all changes">{count.index || '–'} of {count.total}</span>
            )}
            <button className="icon-btn hb-icon" title="Next Change (F7)" aria-label="Next Change" onClick={() => runDiffNav('next')}><IconArrowDown /></button>
          </div>
          <button className="hb-btn" title="Open File" onClick={() => openFile(tab.path, { preview: false })}><IconGoToFile /> Open file</button>
        </>
      )}
      {change && change.code !== '!' && (
        <button className="hb-btn" title="Show this file's changes" onClick={() => openDiff(change, changeStaged, false)}>View changes</button>
      )}
      <MdActions tab={tab} />
      {editable && (
        <button
          className={`hb-btn${readOnly ? ' on' : ''}`}
          title={readOnly ? 'Read-Only Mode is on: click to allow editing' : 'Turn on Read-Only Mode'}
          onClick={toggleReadOnly}
        >
          {readOnly ? <IconLock /> : <IconUnlock />} {readOnly ? 'Read-only' : 'Editable'}
        </button>
      )}
      <button className="hb-btn" title="Open in your editor" onClick={() => api.openInEditor(tab.path, null).catch(ignore)}>
        <IconLinkExternal /> Open in Editor
      </button>
    </div>
  );
}

const fmtCount = (n: number | null | undefined) => (n == null ? '–' : String(n));

/** File title row under the tabs: name, where it lives, git state, line counts, last change. */
function FileHeader({ tab }: { tab: Tab }) {
  const status = useStore((s) => s.status);
  const stats = useStore((s) => s.lineStats);
  const at = useStore((s) => s.changedAt[tab.path]);
  const now = useNow(at != null && Date.now() - at < 3_600_000, 10_000);
  const code = tab.kind === 'commit' ? undefined : statusMap(status).get(tab.path);
  const dir = dirname(tab.path);
  const staged = tab.kind === 'diff' ? tab.staged : !status?.unstaged.some((c) => c.path === tab.path);
  const st = code ? stats[`${staged ? 'i' : 'w'}:${tab.path}`] : undefined;
  const where = tab.kind === 'diff' ? (tab.staged ? 'staged' : 'working tree')
    : tab.kind === 'compare' ? 'on disk vs your edits'
    : tab.kind === 'commit' ? `commit ${tab.commit?.short ?? ''} · ${tab.commit?.subject ?? ''} · read-only`
      : code ? (staged ? 'staged' : CODE_TITLE[code].toLowerCase()) : null;
  return (
    <div className="file-header">
      <div className="fh-title">
        <span className="fh-name">
          {dir && dir.split('/').map((seg, i) => (
            <span key={i} className="fh-crumb">{seg}<IconChevronRight /></span>
          ))}
          <span className="fh-base">{basename(tab.path)}</span>
          {code && <span className="fh-code" style={{ color: gitColorVar(code) }}>{code}</span>}
          {isLive(at, now) && <span className="live-dot" title="Changed in the last minute" />}
          {tab.kind === 'file' && tab.content?.kind === 'tooLarge' && (
            <span className="fh-badge" title="Files over 2 MB open in the large file viewer: read-only, and only the lines on screen are loaded.">Large file · read-only</span>
          )}
        </span>
        <span className="fh-meta">
          {where}
          {st && <>{where ? ' · ' : ''}<span className="add num">+{fmtCount(st.added)}</span> <span className="del num">−{fmtCount(st.removed)}</span></>}
          {at != null && <>{where || st ? ' · ' : ''}changed {agoShort(at, now)}</>}
        </span>
      </div>
      <EditorActions tab={tab} />
    </div>
  );
}

function EditorFooter() {
  const cursor = useStore((s) => s.cursor);
  const readOnly = useStore((s) => s.readOnly);
  const autoSave = useStore((s) => s.autoSave);
  const blameText = useStore((s) => s.blameText);
  const bigInfo = useStore((s) => s.bigInfo);
  const watchPaused = useStore((s) => s.watchPaused);
  const { toggleReadOnly, retryWatch } = useStore.getState();
  const lang = useStore((s) => { const t = s.tabs.find((x) => x.id === s.activeId); return t && t.kind === 'file' ? languageName(t.path) : null; });
  return (
    <footer className="editor-footer">
      {cursor && <span className="ef-item num">Ln {cursor.line}, Col {cursor.col}</span>}
      {cursor && lang && <span className="ef-item">{lang}</span>}
      {bigInfo && <span className="ef-item num">{bigInfo}</span>}
      <span className="ef-spacer" />
      {watchPaused && <PausedButton reason={watchPaused} onRetry={retryWatch} />}
      {blameText && <span className="ef-item ef-blame" title="Last change to this line (View › Line History)">{blameText}</span>}
      {autoSave && (
        <button className="ef-item" title="Auto Save is on (saves 1 s after you stop typing). Click to turn off." onClick={toggleAutoSave}>Auto Save</button>
      )}
      {readOnly && (
        <button className="ef-item ef-pill" title="Read-Only Mode: click to allow editing" onClick={toggleReadOnly}><IconLock /> Read-only</button>
      )}
    </footer>
  );
}

/** Shown only when the file watcher stopped: changes made outside Glance won't appear until retried. */
export function PausedButton({ reason, onRetry }: { reason: string; onRetry: () => void }) {
  return (
    <button
      className="ef-item ef-paused"
      title={`Glance isn't picking up changes made outside the app right now (${reason}). Click to try again.`}
      onClick={onRetry}
    >
      <span className="paused-dot" />Live updates paused · Retry
    </button>
  );
}

/** "File changed on disk" bar (save conflict, or disk change under unsaved edits). */
function ConflictBar({ tab }: { tab: Tab }) {
  const c = useStore((s) => s.conflicts[tab.path]);
  if (!c || tab.kind === 'compare' || tab.kind === 'commit' || (tab.kind === 'diff' && tab.staged)) return null;
  const { openCompare } = useStore.getState();
  return (
    <div className="conflict-bar" role="alert">
      <span className="conflict-icon">!</span>
      <span className="conflict-text">
        {c.kind === 'save' ? 'File changed on disk since you opened it.' : 'File changed on disk.'}
      </span>
      <button className="btn secondary" onClick={() => openCompare(tab.path)}>Compare</button>
      {c.kind === 'save'
        ? <button className="btn secondary" onClick={() => overwrite(tab.path)}>Overwrite</button>
        : <button className="btn secondary" onClick={() => keepMine(tab.path)}>Keep mine</button>}
      <button className="btn secondary" onClick={() => void loadTheirs(tab.path)}>Load theirs</button>
    </div>
  );
}

/** The editor view showing `path`, if it is the focused/mounted one. */
function viewFor(path: string) {
  const v = activeEditor.view;
  return v && viewPaths.get(v) === path ? v : null;
}

/** M18: "N conflicts left ↑ ↓ · Accept All…", or "No conflicts left · Save & Stage". */
function MergeBar({ tab }: { tab: Tab }) {
  const count = useStore((s) => s.mergeCounts[tab.path] ?? 0);
  const status = useStore((s) => s.status);
  const conflicted = !!status?.unstaged.some((c) => c.path === tab.path && c.code === '!');
  if (tab.kind !== 'file' || (!count && !conflicted)) return null;
  const run = (fn: (v: NonNullable<ReturnType<typeof viewFor>>) => void) => { const v = viewFor(tab.path); if (v) fn(v); };
  return (
    <div className={`merge-bar${count ? '' : ' done'}`} role="status">
      {count > 0 ? (
        <>
          <span className="mb-count">{count} conflict{count === 1 ? '' : 's'} left</span>
          <button className="icon-btn hb-icon" title="Previous Conflict" aria-label="Previous Conflict" onClick={() => run((v) => gotoConflict(v, -1))}><IconArrowUp /></button>
          <button className="icon-btn hb-icon" title="Next Conflict" aria-label="Next Conflict" onClick={() => run((v) => gotoConflict(v, 1))}><IconArrowDown /></button>
          <span className="mb-spacer" />
          <button className="hb-btn" onClick={() => run((v) => acceptAll(v, 'current'))}>Accept All Current</button>
          <button className="hb-btn" onClick={() => run((v) => acceptAll(v, 'incoming'))}>Accept All Incoming</button>
        </>
      ) : (
        <>
          <span className="mb-ok">No conflicts left</span>
          <span className="mb-spacer" />
          <button className="btn primary" onClick={() => void saveAndStage(tab.path)}>{tab.dirty ? 'Save & Stage' : 'Stage'}</button>
        </>
      )}
    </div>
  );
}

export function EditorArea() {
  const tabs = useStore((s) => s.tabs);
  const activeId = useStore((s) => s.activeId);
  const active = tabs.find((t) => t.id === activeId) ?? null;
  const setCursor = useStore((s) => s.setCursor);
  useEffect(() => { if (!active || active.kind !== 'file') setCursor(null); }, [active?.id, active?.kind, setCursor]);

  if (!tabs.length) {
    return (
      <main className="editor-area">
        <div className="editor-empty">
          <ArtNoFile />
          <dl className="ee-keys">
            {EMPTY_KEYS.map(([label, keys]) => (
              <div key={label}><dt>{label}</dt><dd>{keys.map((k) => <kbd key={k}>{k}</kbd>)}</dd></div>
            ))}
          </dl>
        </div>
        <EditorFooter />
      </main>
    );
  }

  return (
    <main className="editor-area">
      <div className="tabs-bar" data-tauri-drag-region>
        <div className="tabs" data-tauri-drag-region onWheel={(e) => { e.currentTarget.scrollLeft += e.deltaY; }}>
          {tabs.map((t) => <TabItem key={t.id} tab={t} active={t.id === activeId} />)}
        </div>
      </div>
      {active && active.kind !== 'stash' && <FileHeader tab={active} />}
      {active && active.kind !== 'stash' && <ConflictBar tab={active} />}
      {active && <MergeBar tab={active} />}
      <div className="editor-content">
        {active && (active.kind === 'stash'
          ? <Suspense fallback={null}><StashView key={active.id} tab={active} /></Suspense>
          : withMarkdown(active, active.kind === 'file'
            ? <CodeView key={active.id} tab={active} />
            : <Suspense fallback={null}><DiffView key={active.id} tab={active} /></Suspense>))}
      </div>
      <EditorFooter />
    </main>
  );
}
