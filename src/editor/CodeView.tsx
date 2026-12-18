import { useEffect, useRef } from 'react';
import { Compartment, EditorState, Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { useStore, type Tab } from '../store';
import { languageFor } from './languages';
import { editingSupport, makeCompartments, readOnlyFacets, themeFor, useDarkMode, viewer } from './common';
import { EditorMessage, describe } from './Message';
import { activeEditor, getBuf, isBufDirty, syncBuf, tabStates, textToDoc, viewPaths } from './buffers';
import { editTracker } from '../editing';
import { inlineBlame } from './blame';
import { mergeConflicts } from './mergeConflicts';
import { BigFileView } from './BigFileView';
import { flash, goToDefinition } from './goToDefinition';
import { fileRiver, setRiverBase } from './changeRiver';
import { api } from '../ipc';
import { setting, useSettings } from '../settings';

// Shared by all file views (a Compartment is only a key), so stored states can be re-mounted.
const comps = makeCompartments();
const editFacets = (readOnly: boolean) => (readOnly ? readOnlyFacets() : []);
// M14: View › Inline Blame (git repos only).
const blameComp = new Compartment();
const blameExt = (on: boolean) => (on && useStore.getState().repo?.git ? inlineBlame() : []);
// 1.0 Settings › Editor › Word wrap.
const wrapComp = new Compartment();
const wrapExt = (on: boolean) => (on ? EditorView.lineWrapping : []);

const cursorTracker = EditorView.updateListener.of((u) => {
  if (u.selectionSet || u.docChanged) {
    const head = u.state.selection.main.head;
    const line = u.state.doc.lineAt(head);
    useStore.getState().setCursor({ line: line.number, col: head - line.from + 1 });
  }
});
const focusTracker = EditorView.domEventHandlers({
  focus: (_e, view) => { activeEditor.view = view; return false; },
});

export function CodeView({ tab }: { tab: Tab }) {
  if (tab.error) return <EditorMessage text={tab.error} path={tab.path} />;
  if (!tab.content) return <div className="editor-loading" />;
  // M19: text files over 2 MB open in the read-only large file viewer.
  if (tab.content.kind === 'tooLarge') return <BigFileView tab={tab} />;
  if (tab.content.kind !== 'text') return <EditorMessage text={describe(tab.content)} path={tab.path} />;
  return <TextView tab={tab} text={tab.content.content} hash={tab.content.hash} />;
}

function TextView({ tab, text, hash }: { tab: Tab; text: string; hash: string }) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const dark = useDarkMode();
  const readOnly = useStore((s) => s.readOnly);
  const blameOn = useStore((s) => s.inlineBlame);
  const wordWrap = useSettings((s) => s.s.wordWrap);
  const fontSize = useSettings((s) => s.s.fontSize);
  const lastVersion = useRef(tab.version);
  const lastReveal = useRef<number | null>(null);

  // Create once per tab mount.
  useEffect(() => {
    const { setCursor, saveScroll } = useStore.getState();
    const c = comps;
    const t0 = useStore.getState().tabs.find((t) => t.id === tab.id);
    const buf = syncBuf(tab.path, text, hash);
    const ro = useStore.getState().readOnly;
    // Re-use the state kept while the tab was hidden (keeps undo history), synced to the buffer.
    let state = tabStates.get(tab.id);
    tabStates.delete(tab.id);
    if (state) {
      if (state.doc !== buf.doc && !state.doc.eq(buf.doc)) {
        state = state.update({
          changes: { from: 0, to: state.doc.length, insert: buf.doc },
          annotations: Transaction.addToHistory.of(false),
        }).state;
      }
    } else {
      // Restore the cursor/selection saved when this tab was last shown (unless revealing a line).
      const len = buf.doc.length;
      const sel = t0 && !t0.reveal && t0.selection
        ? { anchor: Math.min(t0.selection.anchor, len), head: Math.min(t0.selection.head, len) }
        : undefined;
      state = EditorState.create({
        doc: buf.doc,
        selection: sel,
        extensions: [
          viewer(),
          editingSupport(),
          c.edit.of(editFacets(ro)),
          c.theme.of(themeFor(dark)),
          c.lang.of([]),
          blameComp.of([]),
          wrapComp.of(wrapExt(setting('wordWrap'))),
          mergeConflicts(),
          goToDefinition(tab.path),
          fileRiver(),
          cursorTracker,
          editTracker,
          focusTracker,
        ],
      });
    }
    const view = new EditorView({ parent: host.current!, state });
    viewPaths.set(view, tab.path);
    activeEditor.view = view;
    // A stored state may carry an old theme / mode.
    view.dispatch({ effects: [
      c.theme.reconfigure(themeFor(dark)), c.edit.reconfigure(editFacets(ro)),
      blameComp.reconfigure(blameExt(useStore.getState().inlineBlame)),
      wrapComp.reconfigure(wrapExt(setting('wordWrap'))),
    ] });
    // The buffer may have been edited (dirty) elsewhere, e.g. in the working-tree diff.
    useStore.getState().markDirty(tab.path, isBufDirty(buf));
    viewRef.current = view;
    const head = view.state.selection.main.head;
    const hl = view.state.doc.lineAt(head);
    setCursor({ line: hl.number, col: head - hl.from + 1 });

    if (t0 && !t0.reveal) {
      requestAnimationFrame(() => {
        view.scrollDOM.scrollTop = t0.scrollTop;
        view.scrollDOM.scrollLeft = t0.scrollLeft;
      });
    }
    let alive = true;
    languageFor(tab.path).then((ext) => {
      if (alive && ext) view.dispatch({ effects: c.lang.reconfigure(ext) });
    });
    return () => {
      alive = false;
      const m = view.state.selection.main;
      saveScroll(tab.id, view.scrollDOM.scrollTop, view.scrollDOM.scrollLeft, { anchor: m.anchor, head: m.head });
      // Keep doc + history while the tab stays loaded (dropped on eviction / close).
      if (useStore.getState().tabs.some((t) => t.id === tab.id && t.loaded)) tabStates.set(tab.id, view.state);
      if (activeEditor.view === view) activeEditor.view = null;
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id]);

  // Theme switches.
  useEffect(() => {
    viewRef.current?.dispatch({ effects: comps.theme.reconfigure(themeFor(dark)) });
  }, [dark]);

  // Read-Only Mode switch (keeps the view and its history).
  useEffect(() => {
    viewRef.current?.dispatch({ effects: comps.edit.reconfigure(editFacets(readOnly)) });
  }, [readOnly]);

  // Inline Blame switch.
  useEffect(() => {
    viewRef.current?.dispatch({ effects: blameComp.reconfigure(blameExt(blameOn)) });
  }, [blameOn]);

  // Settings: word wrap, and re-measure after a code font size change (CSS variable).
  useEffect(() => {
    viewRef.current?.dispatch({ effects: wrapComp.reconfigure(wrapExt(wordWrap)) });
  }, [wordWrap]);
  useEffect(() => {
    viewRef.current?.requestMeasure();
  }, [fontSize]);

  // Live reload: replace the doc in place, preserving scroll. Unsaved edits are never replaced.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || tab.version === lastVersion.current) return;
    lastVersion.current = tab.version;
    const b = getBuf(tab.path);
    if (b && isBufDirty(b)) return;
    const target = b ? b.doc : textToDoc(text);
    if (view.state.doc.eq(target)) return;
    const top = view.scrollDOM.scrollTop, left = view.scrollDOM.scrollLeft;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: target },
      annotations: Transaction.addToHistory.of(false),
    });
    requestAnimationFrame(() => { view.scrollDOM.scrollTop = top; view.scrollDOM.scrollLeft = left; });
  }, [tab.version, text]);

  // M21 change river: compare with the last commit (git repos only; new files get no river).
  const git = useStore((s) => !!s.repo?.git);
  useEffect(() => {
    if (!git) return;
    let alive = true;
    api.headText(tab.path).then((r) => {
      const view = viewRef.current;
      if (!alive || !view) return;
      view.dispatch({ effects: setRiverBase.of(r.kind === 'text' ? textToDoc(r.content) : null) });
    }).catch(() => {});
    return () => { alive = false; };
  }, [tab.id, tab.version, git, tab.path]);

  // Reveal a line (from Search / QuickOpen), or a name on it (M20 Go to Definition / Back / Forward).
  useEffect(() => {
    const view = viewRef.current;
    const r = tab.reveal;
    if (!view || !r || r.nonce === lastReveal.current) return;
    lastReveal.current = r.nonce;
    const n = Math.max(1, Math.min(r.line, view.state.doc.lines));
    const line = view.state.doc.line(n);
    if (r.col == null) {
      view.dispatch({
        selection: { anchor: line.from, head: line.to },
        effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
      });
    } else {
      const at = Math.min(line.from + r.col - 1, line.to);
      const end = Math.min(at + (r.len ?? 0), line.to);
      // Definition sits about a third from the top, like Cursor.
      const third = Math.round(view.scrollDOM.clientHeight / 3);
      view.dispatch({
        selection: { anchor: at, head: end },
        effects: EditorView.scrollIntoView(at, { y: 'start', yMargin: third }),
      });
      if (r.flash) flash(view, line.from);
    }
    view.focus();
  }, [tab.reveal, tab.version]);

  return <div className="cm-host" ref={host} />;
}
