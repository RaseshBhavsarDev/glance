// M15 View Stash: one read-only tab with every changed file of a stash, stacked as inline diffs
// (like VS Code's multi-file diff), plus Apply / Pop / Drop at the top.
import { useEffect, useRef, useState } from 'react';
import { EditorView } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { unifiedMergeView } from '@codemirror/merge';
import { api, type Change, type DiffSides, type ReadResult } from '../ipc';
import { basename, dirname, type Tab } from '../store';
import { FileIcon, IconChevronRight } from '../icons';
import { languageFor } from './languages';
import { readOnlyViewer, themeFor, useDarkMode } from './common';
import { describe } from './Message';
import { gitColorVar } from '../views/git';
import { applyStash, dropStash, stashAge, stashBranch, stashLabel } from '../views/stash';

/** Files shown open at first; the rest start collapsed so a big stash stays light. */
const OPEN_FIRST = 12;

export function StashView({ tab }: { tab: Tab }) {
  const e = tab.stash!;
  const files = tab.stashFiles;
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<void>) => { if (busy) return; setBusy(true); try { await fn(); } finally { setBusy(false); } };
  return (
    <div className="stash-view">
      <div className="file-header stash-header">
        <div className="fh-title">
          <span className="fh-name">{stashLabel(e)}</span>
          <span className="fh-meta">
            Stash{stashBranch(e) ? ` on ${stashBranch(e)}` : ''} · {stashAge(e.time)}{files ? ` · ${files.length} file${files.length === 1 ? '' : 's'}` : ''} · read-only
          </span>
        </div>
        <div className="editor-actions">
          <button className="btn primary" disabled={busy} title="Apply the changes and keep the stash" onClick={() => void act(() => applyStash(e, false))}>Apply</button>
          <button className="hb-btn" disabled={busy} title="Apply the changes and remove the stash" onClick={() => void act(() => applyStash(e, true))}>Pop</button>
          <button className="hb-btn" disabled={busy} title="Delete the stash" onClick={() => void act(() => dropStash(e))}>Drop</button>
        </div>
      </div>
      <div className="stash-files">
        {tab.error && <div className="stash-msg">{tab.error}</div>}
        {!files && !tab.error && <div className="editor-loading" />}
        {files && files.length === 0 && <div className="stash-msg">This stash has no file changes.</div>}
        {files?.map((f, i) => <StashFile key={`${f.code}:${f.path}`} sha={e.sha} file={f} startOpen={i < OPEN_FIRST} />)}
      </div>
    </div>
  );
}

function StashFile({ sha, file, startOpen }: { sha: string; file: Change; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [diff, setDiff] = useState<DiffSides | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!open || diff) return;
    api.stashDiffSides(sha, file.path, file.origPath, file.code === 'U').then(setDiff, (e) => setErr(String(e)));
  }, [open, diff, sha, file]);
  const dir = dirname(file.path);
  return (
    <section className="stash-file">
      <button className="stash-file-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className={`twistie${open ? ' open' : ''}`}><IconChevronRight /></span>
        <FileIcon name={file.path} />
        <span className={`sf-name${file.code === 'D' ? ' strike' : ''}`}>{basename(file.path)}</span>
        <span className="sf-dir">{file.origPath ? `from ${file.origPath}` : dir}</span>
        <span className="sf-code" style={{ color: gitColorVar(file.code) }}>{file.code}</span>
      </button>
      {open && (err ? <div className="stash-msg">{err}</div>
        : diff ? <FileDiff path={file.path} diff={diff} /> : <div className="stash-msg dim">Loading…</div>)}
    </section>
  );
}

const textOf = (r: ReadResult) => (r.kind === 'text' ? r.content : r.kind === 'missing' ? '' : null);

function FileDiff({ path, diff }: { path: string; diff: DiffSides }) {
  const host = useRef<HTMLDivElement>(null);
  const dark = useDarkMode();
  const a = textOf(diff.original), b = textOf(diff.modified);
  useEffect(() => {
    if (a == null || b == null) return;
    let alive = true;
    let view: EditorView | null = null;
    languageFor(path).then((lang) => {
      if (!alive || !host.current) return;
      view = new EditorView({
        parent: host.current,
        state: EditorState.create({
          doc: b,
          extensions: [readOnlyViewer({ activeLine: false }), themeFor(dark), lang ?? [],
            unifiedMergeView({ original: a, mergeControls: false, highlightChanges: true, gutter: true,
              collapseUnchanged: { margin: 3, minSize: 8 } })],
        }),
      });
    });
    return () => { alive = false; view?.destroy(); };
  }, [path, a, b, dark]);
  if (a == null || b == null) {
    const r = a == null ? diff.original : diff.modified;
    return <div className="stash-msg">{describe(r) || 'The diff is not displayed.'}</div>;
  }
  return <div className="stash-diff" ref={host} />;
}
