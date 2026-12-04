// M18 Merge conflicts: actions shared by Source Control and the editor's merge bar.
// Staging a conflicted file checks it for leftover markers first; abort and rebase-continue
// go through Rust (`op_abort`, `op_continue`).
import { useStore, basename } from '../store';
import { api, type OpKind, type RepoOp, type Status } from '../ipc';
import { getBuf, isPathDirty } from '../editor/buffers';
import { hasMarkers } from '../editor/mergeConflicts';
import { savePath } from '../editing';

export const OP_NOUN: Record<OpKind, string> = { merge: 'Merge', rebase: 'Rebase', cherryPick: 'Cherry-Pick', revert: 'Revert' };

/** "Merging feature/x into main" etc. Returns [verb, incoming, joiner, current]. */
export function opParts(op: RepoOp): [string, string, string, string] {
  const inc = op.incoming ?? 'changes';
  const cur = op.current ?? 'HEAD';
  switch (op.kind) {
    case 'merge': return ['Merging', inc, 'into', cur];
    case 'rebase': return ['Rebasing', cur, 'onto', inc];
    case 'cherryPick': return ['Cherry-picking', inc, 'onto', cur];
    case 'revert': return ['Reverting', inc, 'on', cur];
  }
}

export const conflictPaths = (st: Status | null) =>
  (st?.unstaged ?? []).filter((c) => c.code === '!').map((c) => c.path);

/** Text that would be staged for `path`: the saved file. */
async function diskText(path: string): Promise<string | null> {
  try {
    const r = await api.readFile(path);
    return r.kind === 'text' ? r.content : null;
  } catch { return null; }
}

/**
 * Stage paths; for conflicted ones, first save unsaved edits (asking) and warn about leftover
 * conflict markers (VS Code-style safety; Glance asks instead of refusing).
 */
export async function stageChecked(paths: string[]): Promise<void> {
  const s = useStore.getState();
  const conflicted = new Set(conflictPaths(s.status));
  const risky = paths.filter((p) => conflicted.has(p));
  for (const p of risky) {
    if (isPathDirty(p)) {
      const r = await s.ask({
        title: `Save ${basename(p)} before staging?`,
        detail: 'Staging uses the file on disk, which doesn’t have your latest edits yet.',
        buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'save', label: 'Save & Stage', primary: true }],
      });
      if (r !== 'save' || !(await savePath(p))) return;
    }
  }
  const marked: string[] = [];
  for (const p of risky) {
    const text = getBuf(p)?.doc.toString() ?? (await diskText(p));
    if (text != null && hasMarkers(text)) marked.push(p);
  }
  if (marked.length) {
    const one = marked.length === 1;
    const r = await s.ask({
      title: one ? `${basename(marked[0])} still has conflict markers` : `${marked.length} files still have conflict markers`,
      detail: 'Staging now would commit the <<<<<<< / ======= / >>>>>>> lines. Stage anyway?',
      buttons: [{ id: 'stage', label: 'Stage Anyway' }, { id: 'keep', label: 'Keep Resolving', primary: true }],
    });
    if (r !== 'stage') return;
  }
  try { await api.stage(paths); } catch { /* toasted */ }
  await s.refreshStatus();
}

/** Save (if needed) and stage the open conflicted file: the merge bar's "Save & Stage". */
export async function saveAndStage(path: string): Promise<void> {
  if (isPathDirty(path) && !(await savePath(path))) return;
  await stageChecked([path]);
}

/** Abort Merge / Rebase / Cherry-Pick / Revert, after confirming. */
export async function abortOp(): Promise<void> {
  const s = useStore.getState();
  const op = s.status?.op;
  if (!op) return;
  const noun = OP_NOUN[op.kind];
  const cmd = op.kind === 'cherryPick' ? 'cherry-pick' : op.kind;
  const r = await s.ask({
    title: `Abort the ${noun.toLowerCase()}?`,
    detail: `Runs git ${cmd} --abort. Conflict fixes you made are lost and ${op.current ?? 'the branch'} goes back to how it was before.`,
    buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: `Abort ${noun}`, primary: true, danger: true }],
  });
  if (r !== 'ok') return;
  try {
    await api.opAbort();
    s.setCommitMessage('');
    s.toast(`${noun} aborted`, 'info');
  } catch { /* toasted */ }
  await s.refreshStatus();
}

/** Continue Rebase (each commit keeps its own message). */
export async function continueRebase(): Promise<void> {
  const s = useStore.getState();
  try {
    await api.opContinue();
    await s.refreshStatus();
    s.toast(useStore.getState().status?.op ? 'Rebase continued' : 'Rebase finished', 'success');
  } catch { await s.refreshStatus(); }
}
