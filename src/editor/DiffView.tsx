import { useEffect, useRef } from 'react';
import { ChangeSet, EditorState, Transaction, type Extension, type Text } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import {
  MergeView, unifiedMergeView, goToNextChunk, goToPreviousChunk, getOriginalDoc, originalDocChangeEffect, getChunks,
} from '@codemirror/merge';
import { useStore, type DiffMode, type Tab } from '../store';
import type { DiffSides, ReadResult } from '../ipc';
import { languageFor } from './languages';
import { editingSupport, readOnlyFacets, readOnlyViewer, themeFor, useDarkMode, viewer } from './common';
import { activeEditor, getBuf, isBufDirty, syncBuf, viewPaths } from './buffers';
import { editTracker } from '../editing';
import { EditorMessage, formatSize } from './Message';
import { diffNav, runDiffNav } from '../keybindings';
import { goToDefinition } from './goToDefinition';
import { changeRiver, marksFromChunks } from './changeRiver';
import { StageActions, writeIndex } from './StageActions';
import { clearTicks, hunkRows, picksFor, refreshAllRows, rowContext, tickedLines, type HunkCtl } from './hunkRows';
import { hasPicks } from './lineStaging';
import { setDiffCounter } from './diffCounter';

/** Change the cursor is on (chunks starting at or before it) of the total, for the toolbar. */
function publishCounter(v: { a: EditorView | null; b: EditorView } | null) {
  if (!v) return;
  const view = v.a?.hasFocus ? v.a : v.b;
  const r = getChunks(view.state);
  if (!r) return;
  const head = view.state.selection.main.head, onA = r.side === 'a';
  let index = 0;
  for (const c of r.chunks) { if ((onA ? c.fromA : c.fromB) <= head) index++; else break; }
  setDiffCounter({ index, total: r.chunks.length });
}

function textOf(r: ReadResult): string | null {
  if (r.kind === 'text') return r.content;
  if (r.kind === 'missing') return '';
  return null;
}

function sizeOf(r: ReadResult): string {
  if (r.kind === 'binary' || r.kind === 'tooLarge') return formatSize(r.size);
  if (r.kind === 'text') return formatSize(new Blob([r.content]).size);
  return '—';
}

export function DiffView({ tab }: { tab: Tab }) {
  const mode = useStore((s) => s.diffMode);
  if (tab.error) return <EditorMessage text={tab.error} path={tab.path} />;
  if (!tab.diff) return <div className="editor-loading" />;
  const a = textOf(tab.diff.original), b = textOf(tab.diff.modified);
  if (a == null || b == null) {
    const kind = tab.diff.original.kind === 'tooLarge' || tab.diff.modified.kind === 'tooLarge' ? 'too large' : 'binary';
    return (
      <EditorMessage
        text={`The diff is not displayed because the file is ${kind} (${sizeOf(tab.diff.original)} → ${sizeOf(tab.diff.modified)}).`}
        path={tab.path}
      />
    );
  }
  return <Merge key={mode} tab={tab} diff={tab.diff} a={a} b={b} mode={mode} />;
}

const focusTracker = EditorView.domEventHandlers({
  focus: (_e, view) => { activeEditor.view = view; return false; },
});

/** Replace a view's doc without an undo step (live refresh). */
function replaceDoc(view: EditorView, doc: Text | string) {
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: doc },
    annotations: Transaction.addToHistory.of(false),
  });
}

const chunkKeys = keymap.of([
  { key: 'F7', run: () => { runDiffNav('next'); return true; } },
  { key: 'Shift-F7', run: () => { runDiffNav('prev'); return true; } },
]);

function Merge({ tab, diff, a, b, mode }: { tab: Tab; diff: DiffSides; a: string; b: string; mode: DiffMode }) {
  const host = useRef<HTMLDivElement>(null);
  const dark = useDarkMode();
  const readOnly = useStore((s) => s.readOnly);
  const scrollRef = useRef<{ top: number; left: number } | null>(null);
  const firstBuild = useRef(true);
  // Live views, for in-place refresh when the tab reloads (no rebuild → cursor and history survive).
  const views = useRef<{ a: EditorView | null; b: EditorView; unified: boolean; version: number } | null>(null);
  // Working-tree side of an unstaged diff shares the file's edit buffer.
  const bufferBacked = tab.kind === 'diff' && !tab.staged && diff.modified.kind === 'text';
  const editable = bufferBacked && !readOnly;
  const latest = useRef({ version: tab.version, a, b, bufferBacked, path: tab.path });
  // 1.0 hunk/line staging: working-tree and index diffs only (not compare/commit/stash), and not
  // while conflicted or while the working-tree buffer has unsaved edits.
  const stagePing = useRef<() => void>(() => {});
  const conflicted = useStore((s) => !!s.status?.unstaged.some((c) => c.path === tab.path && c.code === '!'));
  const canStage = tab.kind === 'diff' && !conflicted && !tab.dirty;
  latest.current = { version: tab.version, a, b, bufferBacked, path: tab.path };
  // 1.0 hunk header rows + line checkboxes (hunkRows.ts); read live by the CodeMirror extension.
  const busy = useRef(false);
  const ctl = useRef<HunkCtl>({ staged: tab.staged, enabled: canStage, unified: mode === 'unified', views: () => views.current, act: () => {} }).current;
  ctl.staged = tab.staged;
  ctl.enabled = canStage;
  ctl.act = (idx, onlyTicked) => {
    const v = views.current;
    const ctx = v && rowContext(v.a?.state ?? null, v.b.state);
    if (!v || !ctx || !ctx.hunks[idx] || busy.current || !ctl.enabled) return;
    const picks = picksFor(ctx, idx, tickedLines(v.a?.state), tickedLines(v.b.state), onlyTicked, v.unified);
    if (!hasPicks(picks)) return;
    v.a?.dispatch({ effects: clearTicks.of(null) });
    v.b.dispatch({ effects: clearTicks.of(null) });
    busy.current = true;
    void writeIndex(ctx, picks, tab.path, diff, tab.staged).finally(() => { busy.current = false; });
  };
  useEffect(() => refreshAllRows(views.current), [canStage]);

  /** Apply the latest loaded content to the live views (the merge view re-diffs by itself). */
  const refresh = () => {
    const v = views.current;
    const L = latest.current;
    if (!v || v.version === L.version) return;
    v.version = L.version;
    if (v.unified) {
      const orig = getOriginalDoc(v.b.state);
      if (orig.toString() !== L.a) {
        v.b.dispatch({
          effects: originalDocChangeEffect(v.b.state, ChangeSet.of([{ from: 0, to: orig.length, insert: L.a }], orig.length)),
        });
      }
    } else if (v.a && v.a.state.doc.toString() !== L.a) {
      replaceDoc(v.a, L.a);
    }
    if (L.bufferBacked) {
      const buf = getBuf(L.path);
      if (buf && !isBufDirty(buf) && !v.b.state.doc.eq(buf.doc)) replaceDoc(v.b, buf.doc);
    } else if (v.b.state.doc.toString() !== L.b) {
      replaceDoc(v.b, L.b);
    }
  };

  useEffect(() => {
    let alive = true;
    const parent = host.current!;
    let destroy: () => void = () => {};
    let scroller: HTMLElement | null = null;
    const bDoc: Text | string = bufferBacked && diff.modified.kind === 'text'
      ? syncBuf(tab.path, diff.modified.content, diff.modified.hash).doc
      : b;

    languageFor(tab.path).then((lang) => {
      if (!alive) return;
      const defA = goToDefinition(tab.origPath ?? tab.path), defB = goToDefinition(tab.path);
      const stageListen = EditorView.updateListener.of(() => { stagePing.current(); publishCounter(views.current); });
      ctl.unified = mode === 'unified';
      const rows = hunkRows(ctl);
      const base: Extension[] = [readOnlyViewer({ activeLine: false }), themeFor(dark), chunkKeys, stageListen, rows, lang ?? [], defA];
      const bExt: Extension[] = bufferBacked
        ? [viewer({ activeLine: false }), editingSupport(), editable ? [] : readOnlyFacets(), themeFor(dark),
          chunkKeys, stageListen, rows, lang ?? [], editTracker, focusTracker, defB]
        : [...base.slice(0, -1), defB];
      if (mode === 'split') {
        // M21 change river on the right side; the split view scrolls its outer element.
        const split: { mv: MergeView | null } = { mv: null };
        const river = changeRiver((v) => {
          const r = getChunks(v.state);
          return r && split.mv ? marksFromChunks(r.chunks, split.mv.a.state.doc, v.state.doc) : [];
        }, { mount: () => (split.mv ? { host: parent, scroller: split.mv.dom } : null) });
        const mv = new MergeView({
          parent,
          a: { doc: a, extensions: base },
          b: { doc: bDoc, extensions: [bExt, river] },
          highlightChanges: true,
          gutter: true,
        });
        split.mv = mv;
        scroller = mv.dom;
        views.current = { a: mv.a, b: mv.b, unified: false, version: tab.version };
        if (bufferBacked) { viewPaths.set(mv.b, tab.path); activeEditor.view = mv.b; }
        refresh();
        refreshAllRows(views.current);
        publishCounter(views.current);
        diffNav.next = () => { goToNextChunk(mv.b); mv.b.focus(); };
        diffNav.prev = () => { goToPreviousChunk(mv.b); mv.b.focus(); };
        destroy = () => mv.destroy();
      } else {
        const view = new EditorView({
          parent,
          state: EditorState.create({
            doc: bDoc,
            extensions: [bExt, unifiedMergeView({ original: a, mergeControls: false, highlightChanges: true, gutter: true }),
              changeRiver((v) => {
                const r = getChunks(v.state);
                return r ? marksFromChunks(r.chunks, getOriginalDoc(v.state), v.state.doc) : [];
              })],
          }),
        });
        scroller = view.scrollDOM;
        views.current = { a: null, b: view, unified: true, version: tab.version };
        if (bufferBacked) { viewPaths.set(view, tab.path); activeEditor.view = view; }
        refresh();
        refreshAllRows(views.current);
        publishCounter(views.current);
        diffNav.next = () => { goToNextChunk(view); view.focus(); };
        diffNav.prev = () => { goToPreviousChunk(view); view.focus(); };
        destroy = () => view.destroy();
      }
      const saved = scrollRef.current ?? (firstBuild.current ? { top: tab.scrollTop, left: tab.scrollLeft } : null);
      firstBuild.current = false;
      if (saved && scroller) {
        const s = scroller;
        requestAnimationFrame(() => { s.scrollTop = saved.top; s.scrollLeft = saved.left; });
      }
    });

    return () => {
      alive = false;
      if (scroller) {
        scrollRef.current = { top: scroller.scrollTop, left: scroller.scrollLeft };
        useStore.getState().saveScroll(tab.id, scroller.scrollTop, scroller.scrollLeft);
      }
      diffNav.next = diffNav.prev = null;
      setDiffCounter(null);
      if (views.current && activeEditor.view === views.current.b) activeEditor.view = null;
      views.current = null;
      destroy();
    };
    // Rebuild on theme / mode / read-only change; scroll position is carried over. Content
    // reloads are applied in place below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id, dark, mode, editable]);

  // Live refresh in place.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(refresh, [tab.version, a, b, bufferBacked, tab.path]);

  return (
    <>
      <div className={`cm-host diff-host diff-${mode}`} ref={host} />
      {canStage && (
        <StageActions host={host} views={() => views.current} ping={stagePing} path={tab.path} diff={diff} staged={tab.staged} />
      )}
    </>
  );
}
