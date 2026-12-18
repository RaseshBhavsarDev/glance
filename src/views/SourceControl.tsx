import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { agoShort, anyRecent, isLive, useNow } from '../live';
import { useStore, basename, dirname, ls } from '../store';
import { ArtClean, ArtNoGit } from './EmptyArt';
import { api, errText, isMissingIdentity, type Change, type LineStat } from '../ipc';
import { ContextMenu } from '../overlays/ContextMenu';
import { copyIdentity, finalMessage, joinMessage, loadIdentity, openRepoGitConfig, setAmend, splitMessage, undoLastCommit, useGit, type PendingCommit } from '../gitActions';
import {
  FileIcon, IconCheck, IconChevronDown, IconChevronRight, IconDiscard, IconGoToFile, IconMinus, IconPlus, IconRefresh,
} from '../icons';
import { CODE_TITLE, gitColorVar } from './git';
import { openChangeMenu, openMoreActions } from './stash';
import { OP_NOUN, abortOp, conflictPaths, continueRebase, opParts, stageChecked } from './merge';

const AUTO_STAGE_KEY = 'glance.commitStageAll';
const VIEW_MODE_KEY = 'glance.scmViewMode';
type ViewMode = 'tree' | 'cards';

const IconMore = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <circle cx="3.5" cy="8" r="1.2" /><circle cx="8" cy="8" r="1.2" /><circle cx="12.5" cy="8" r="1.2" />
  </svg>
);

/** Right-click menu of a change: open, stage/unstage, discard, Stash File… (M15). */
function onChangeMenu(e: React.MouseEvent, change: Change, staged: boolean) {
  e.preventDefault();
  e.stopPropagation();
  const { openDiff, openFile } = useStore.getState();
  openChangeMenu(e.clientX, e.clientY, [change], staged, {
    open: () => openDiff(change, staged, false),
    openFile: change.code === 'D' ? undefined : () => openFile(change.path, { preview: false }),
    stage: () => void (staged ? run(api.unstage([change.path])) : stageChecked([change.path])),
    discard: staged || change.code === '!' ? undefined : () => void confirmDiscard([change]),
  });
}

const IconViewTree = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.1">
    <path d="M2.5 3.5h4M5 6.5h8.5M5 9.5h8.5M5 12.5h8.5M3.5 4v8.5h1.5M3.5 6.5h1.5M3.5 9.5h1.5" />
  </svg>
);
const IconViewCards = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.1">
    <rect x="2.5" y="2.5" width="11" height="4.5" rx="1.5" /><rect x="2.5" y="9" width="11" height="4.5" rx="1.5" />
  </svg>
);

interface DirNode { name: string; path: string; dirs: Map<string, DirNode>; files: Change[] }

/** Group changes into folders, compacting single-child chains ("mcp / feasibility") like Cursor. */
function buildTree(changes: Change[]): DirNode {
  const root: DirNode = { name: '', path: '', dirs: new Map(), files: [] };
  for (const c of changes) {
    const parts = c.path.split('/');
    let node = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      let next = node.dirs.get(seg);
      if (!next) {
        next = { name: seg, path: node.path ? `${node.path}/${seg}` : seg, dirs: new Map(), files: [] };
        node.dirs.set(seg, next);
      }
      node = next;
    }
    node.files.push(c);
  }
  const compact = (n: DirNode): DirNode => {
    for (const [k, d] of n.dirs) {
      let cur = d;
      while (cur.files.length === 0 && cur.dirs.size === 1) {
        const only = [...cur.dirs.values()][0];
        cur = { ...only, name: `${cur.name} / ${only.name}` };
      }
      n.dirs.set(k, compact(cur));
    }
    return n;
  };
  return compact(root);
}

function allChanges(n: DirNode): Change[] {
  const out = [...n.files];
  for (const d of n.dirs.values()) out.push(...allChanges(d));
  return out;
}

const CODE_RANK: Record<string, number> = { '!': 5, M: 4, T: 4, D: 3, R: 2, C: 2, A: 1, U: 1 };
function folderCode(changes: Change[]): Change['code'] {
  return changes.reduce((best, c) => (CODE_RANK[c.code] > CODE_RANK[best] ? c.code : best), changes[0].code);
}
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

async function run(p: Promise<unknown>) {
  try { await p; } catch { /* toasted */ }
  await useStore.getState().refreshStatus();
}

async function confirmDiscard(changes: Change[]) {
  const { ask, lineStats } = useStore.getState();
  const untracked = changes.filter((c) => c.code === 'U').length;
  let add = 0, del = 0;
  for (const c of changes) { const l = lineStats[`w:${c.path}`]; add += l?.added ?? 0; del += l?.removed ?? 0; }
  const title = changes.length === 1
    ? `Discard changes to ${basename(changes[0].path)}?`
    : `Discard changes in ${changes.length} files?`;
  const lines = add || del ? `${add} added and ${del} removed line${add + del === 1 ? '' : 's'} will be lost. ` : '';
  const detail = untracked === changes.length
    ? `${untracked === 1 ? 'This new file' : `These ${untracked} new files`} will be moved to the Trash.`
    : `${lines}This can’t be undone from Glance.${untracked ? ` ${untracked} new file${untracked === 1 ? '' : 's'} will be moved to the Trash.` : ''}`;
  const r = await ask({
    title, detail,
    buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Discard', primary: true, danger: true }],
  });
  if (r === 'ok') await run(api.discard(changes.map((c) => c.path)));
}

/** Commit from the commit box. `push`: Commit & Push (⌘⇧↵). Resolves true when a commit was made. */
async function doCommit(push = false): Promise<boolean> {
  const s = useStore.getState();
  const st = s.status;
  const message = finalMessage(s.commitMessage);
  const amend = useGit.getState().amend && !!st?.hasCommits && !st?.op;
  if (!st) return false;
  // M18: a rebase continues with each commit's own message.
  if (st.op?.kind === 'rebase') {
    if (conflictPaths(st).length) { s.toast('Resolve the files with conflicts and stage them first.', 'info'); return false; }
    await continueRebase();
    return false;
  }
  if (!message.trim()) { s.toast('Please provide a commit message.', 'info'); return false; }
  if (!splitMessage(message).subject.trim()) { s.toast('Please provide a commit subject.', 'info'); return false; }
  if (conflictPaths(st).length) { s.toast('Resolve the files with conflicts and stage them first.', 'info'); return false; }
  let stageAll = false;
  // A merge may be committed with nothing staged (e.g. every conflict resolved to "current").
  // Amend may also have nothing staged (message only).
  if (!amend && st.staged.length === 0 && !(st.op && st.unstaged.length === 0)) {
    if (st.unstaged.length === 0) { s.toast('There are no changes to commit.', 'info'); return false; }
    if (ls.get(AUTO_STAGE_KEY) !== 'always') {
      const r = await s.ask({
        title: 'There are no staged changes to commit.',
        detail: 'Would you like to stage all your changes and commit them directly?',
        buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'always', label: 'Always' }, { id: 'yes', label: 'Yes', primary: true }],
      });
      if (r !== 'yes' && r !== 'always') return false;
      if (r === 'always') ls.set(AUTO_STAGE_KEY, 'always');
    }
    stageAll = true;
  }
  return performCommit({ message, stageAll, amend, push });
}

/** Run the commit itself (also the retry after "Save for this repo & commit"). */
async function performCommit(p: PendingCommit): Promise<boolean> {
  const s = useStore.getState();
  const op = s.status?.op ?? null;
  let ok = false;
  try {
    const oid = await api.commit(p.message, p.stageAll, p.amend);
    ok = true;
    useGit.setState({ amend: false, draft: '', needIdentity: null });
    s.setCommitMessage('');
    if (!p.push) {
      s.toast(op ? `${OP_NOUN[op.kind]} committed (${oid})` : p.amend ? `Amended ${oid}` : `Committed ${oid}`, op ? 'success' : 'info');
    }
  } catch (e) {
    if (isMissingIdentity(e)) useGit.setState({ needIdentity: p });
    else s.toast(errText(e), 'error');
  }
  await s.refreshStatus();
  if (ok && p.push) await useStore.getState().push();
  return ok;
}

const CODE_LABEL: Record<Change['code'], string> = {
  M: 'M', A: 'A', D: 'D', R: 'R', C: 'C', T: 'T', U: 'U', '!': '!',
};

/** Pinned commit box at the bottom of the Changes view. */
function Composer() {
  const status = useStore((s) => s.status);
  const root = useStore((s) => s.repo?.root);
  const message = useStore((s) => s.commitMessage);
  const setMessage = useStore((s) => s.setCommitMessage);
  const amend = useGit((g) => g.amend);
  const needIdentity = useGit((g) => g.needIdentity);
  const identityForm = useGit((g) => g.identityForm);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const { subject, body } = splitMessage(message);
  const subjLen = subject.trim().length;
  // Grow with wrapped text (not just newlines), then scroll: subject up to 3 lines, body up to 8.
  useLayoutEffect(() => {
    const fit = (el: HTMLTextAreaElement | null, minH: number, lines: number) => {
      if (!el) return;
      el.style.height = 'auto';
      const max = lines * 18 + 12;
      el.style.height = `${Math.min(Math.max(el.scrollHeight, minH), max)}px`;
      el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
    };
    fit(boxRef.current, 30, 3);
    fit(bodyRef.current, 30, 8);
  }, [message]);
  // A new repo: fresh amend state, and re-read who commits here.
  useEffect(() => {
    useGit.setState({ amend: false, draft: '', needIdentity: null, identityForm: false });
    void loadIdentity();
  }, [root]);
  const branch = status?.branch ?? status?.head ?? 'HEAD';
  const staged = status?.staged.length ?? 0;
  const total = new Set([...(status?.staged ?? []), ...(status?.unstaged ?? [])].map((c) => c.path)).size;
  // M18: merge / cherry-pick / revert / rebase in progress.
  const op = status?.op ?? null;
  const conflicted = conflictPaths(status).length;
  const rebase = op?.kind === 'rebase';
  const canAmend = !!status?.hasCommits && !op;
  const amending = amend && canAmend;
  const label = rebase ? 'Continue Rebase' : op ? `Commit ${OP_NOUN[op.kind]}` : amending ? 'Amend'
    : staged > 0 ? `Commit ${staged} file${staged === 1 ? '' : 's'}` : total > 0 ? `Commit all ${total}` : 'Commit';
  // Prefill git's prepared message (MERGE_MSG) once per operation, like VS Code.
  const filledFor = useRef<string | null>(null);
  const opKey = op ? `${op.kind}:${op.incoming ?? ''}:${op.message ?? ''}` : null;
  useLayoutEffect(() => {
    if (!opKey) { filledFor.current = null; return; }
    if (filledFor.current === opKey) return;
    filledFor.current = opKey;
    if (op?.message && !useStore.getState().commitMessage.trim()) setMessage(op.message);
  }, [opKey, op?.message, setMessage]);

  const commit = async (push = false) => {
    if (busy) return;
    setBusy(true);
    try { await doCommit(push); } finally { setBusy(false); }
  };
  const canCommit = !busy && conflicted === 0 && (total > 0 || !!op || amending);
  // ⌘↵ commit, ⌘⇧↵ commit & push; Enter in Subject moves to Body.
  const onKey = (inSubject: boolean) => (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      if (e.shiftKey && !rebase) { if (canCommit) void commit(true); } else void commit();
    } else if (inSubject) {
      e.preventDefault();
      const el = bodyRef.current;
      if (el) { el.focus(); el.setSelectionRange(0, 0); }
    }
  };

  return (
    <div className="composer">
      <div className="composer-head">
        {!rebase && (
          <label className={`amend-toggle${canAmend ? '' : ' disabled'}`} title={canAmend ? 'Rewrite the last commit with the staged changes and this message' : 'There is no commit to amend'}>
            <input type="checkbox" role="switch" checked={amending} disabled={!canAmend} onChange={(e) => void setAmend(e.target.checked)} />
            <span className="amend-switch" aria-hidden="true" />
            Amend last commit
          </label>
        )}
        <span className="composer-label num">
          on {branch} · {conflicted > 0 ? `${conflicted} unresolved` : `${staged} of ${total} staged`}
        </span>
      </div>
      <div className={`commit-fields${rebase ? ' disabled' : ''}`}>
        <div className="commit-subject-wrap">
          <textarea
            id="commit-msg"
            ref={boxRef}
            className="commit-input commit-subject"
            aria-label="Commit subject"
            placeholder={rebase ? 'Each commit keeps its own message' : 'Summary of what changed'}
            disabled={rebase}
            value={rebase ? '' : subject}
            rows={1}
            spellCheck={false}
            onChange={(e) => {
              // Single line: a pasted multi-line message splits into subject and body.
              const v = e.target.value;
              if (v.includes('\n')) {
                const p = splitMessage(v);
                setMessage(joinMessage(p.subject, p.body || body));
              } else setMessage(joinMessage(v, body));
            }}
            onKeyDown={onKey(true)}
          />
          {!rebase && <span className={`commit-count num${subjLen > 72 ? ' over' : subjLen > 50 ? ' warn' : ''}`} aria-hidden="true">{subjLen}/50</span>}
        </div>
        {!rebase && (
          <textarea
            ref={bodyRef}
            className="commit-body"
            aria-label="Commit body"
            placeholder="Body (optional)"
            value={body}
            rows={2}
            spellCheck={false}
            onChange={(e) => setMessage(joinMessage(subject, e.target.value))}
            onKeyDown={onKey(false)}
          />
        )}
      </div>
      {needIdentity ? <IdentityForm pending={needIdentity} /> : identityForm && !rebase && <IdentityForm pending={null} />}
      <div className="composer-row">
        <span className="commit-split">
          <button
            className="btn primary commit-btn"
            disabled={!canCommit}
            title={conflicted > 0 ? 'Resolve the files with conflicts and stage them first' : undefined}
            onClick={() => void commit()}
          >
            {label} {!rebase && <span className="kbd-hint">⌘↵</span>}
          </button>
          {!rebase && (
            <button
              className="btn primary commit-more"
              aria-label="More commit actions"
              title="More commit actions"
              disabled={busy}
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.right - 200, y: r.bottom + 4 }); }}
            ><IconChevronDown /></button>
          )}
        </span>
      </div>
      {!rebase && <IdentityLine />}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: amending ? 'Amend & Push' : 'Commit & Push', hint: '⌘⇧↵', disabled: !canCommit, run: () => void commit(true) },
            'sep',
            { label: amending ? 'Stop Amending' : 'Amend Last Commit', disabled: !canAmend, run: () => void setAmend(!amending) },
            { label: 'Undo Last Commit', disabled: !status?.hasCommits || !!op, run: () => void undoLastCommit() },
          ]}
        />
      )}
    </div>
  );
}

const SCOPE_HINT: Record<string, string> = {
  local: 'From this repository’s .git/config',
  worktree: 'From this worktree’s Git config',
  global: 'From your user Git config (~/.gitconfig or an includeIf)',
  system: 'From the system Git config',
};

/** "Committing as Name <email>": click for where it comes from. Glance never sets a global identity. */
function IdentityLine() {
  const id = useGit((g) => g.identity);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!wrapRef.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('mousedown', onDown, true); document.removeEventListener('keydown', onKey, true); };
  }, [open]);
  if (!id) return null;
  const has = !!id.name && !!id.email;
  const local = id.scope === 'local' || id.scope === 'worktree';
  const from = !has ? 'No name or email is set for this repo' : id.scope ? SCOPE_HINT[id.scope] ?? `From ${id.scope} Git config` : 'From Git config';
  const act = (f: () => void) => () => { setOpen(false); f(); };
  return (
    <div ref={wrapRef} className="identity-wrap">
      <button
        type="button"
        className={`identity-line${has ? '' : ' missing'}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={from}
        onClick={() => setOpen((o) => !o)}
      >
        <svg className="il-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="2.5" /><path d="M10.5 8v1a1.75 1.75 0 0 0 3.5 0V8a6 6 0 1 0-2.4 4.8" /></svg>
        {has
          ? <span className="il-text">Committing as <span className="identity-name">{id.name}</span> &lt;{id.email}&gt;{local && <span className="identity-scope"> (repo)</span>}</span>
          : <span className="il-text">No Git identity for this repo</span>}
      </button>
      {open && (
        <div className="identity-pop" role="dialog" aria-label="Commit identity">
          <div className="ip-head">
            {has ? <>
              <div className="ip-name">{id.name}</div>
              <div className="ip-email">&lt;{id.email}&gt;</div>
            </> : <div className="ip-name">No identity</div>}
            <div className="ip-from">{from}</div>
          </div>
          <div className="ip-sep" />
          <button type="button" className="ip-item" onClick={act(openRepoGitConfig)}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.75h5.5L13 5.25v9H4z" /><path d="M9.25 1.75v3.75H13" /></svg>
            Open this repo’s Git config
          </button>
          <button type="button" className="ip-item" disabled={!has} onClick={act(() => void copyIdentity())}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5.25" y="5.25" width="8" height="8" rx="1.5" /><path d="M10.75 5.25v-1.5a1.5 1.5 0 0 0-1.5-1.5h-5a1.5 1.5 0 0 0-1.5 1.5v5a1.5 1.5 0 0 0 1.5 1.5h1.5" /></svg>
            Copy identity
          </button>
          <button type="button" className="ip-item" onClick={act(() => useGit.setState({ identityForm: true }))}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="5.5" r="2.5" /><path d="M3 13.5c.6-2.3 2.6-3.5 5-3.5s4.4 1.2 5 3.5" /></svg>
            Set for this repo only…
          </button>
          <div className="ip-sep" />
          <p className="ip-note">Glance never changes your user or system Git config.</p>
        </div>
      )}
    </div>
  );
}

/** Shown only after a commit failed for want of an identity. Writes this repo's .git/config, never the global one. */
function IdentityForm({ pending }: { pending: PendingCommit | null }) {
  const id = useGit((g) => g.identity);
  const [name, setName] = useState(id?.name ?? '');
  const [email, setEmail] = useState(id?.email ?? '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!name.trim() || !email.trim()) { useStore.getState().toast('Please enter a name and an email.', 'info'); return; }
    setBusy(true);
    try {
      await api.setRepoIdentity(name.trim(), email.trim());
      await loadIdentity();
      useGit.setState({ needIdentity: null, identityForm: false });
      if (pending) await performCommit({ ...pending, message: finalMessage(useStore.getState().commitMessage) || pending.message });
    } catch { /* toasted */ } finally { setBusy(false); }
  };
  return (
    <form className="identity-form" role={pending ? 'alert' : undefined} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="if-head">
        {pending && <svg className="if-warn" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.25 14.25 13.25H1.75z" /><path d="M8 6.5v3" /><path d="M8 11.5v.01" /></svg>}
        <div>
          <div className="if-title">{pending ? 'This repository has no name or email set' : 'Commit identity for this repo'}</div>
          <div className="if-sub">{pending ? 'The commit didn’t go through. Add one for this repo.' : 'Used only for commits in this repository.'}</div>
        </div>
      </div>
      <label><span>Name</span><input className="if-input" value={name} placeholder="Name" autoFocus spellCheck={false} onChange={(e) => setName(e.target.value)} /></label>
      <label><span>Email</span><input className="if-input" type="email" value={email} placeholder="name@example.com" spellCheck={false} onChange={(e) => setEmail(e.target.value)} /></label>
      <div className="if-actions">
        <button type="submit" className="btn primary" disabled={busy}>{pending ? <>Save for this repo &amp; commit</> : 'Save for this repo'}</button>
        <button type="button" className="btn" onClick={() => useGit.setState({ needIdentity: null, identityForm: false })}>Cancel</button>
      </div>
      <div className="if-note">Saved to this repo’s .git/config only. Your other repositories aren’t touched.</div>
    </form>
  );
}

/** M18: "Merging feature/x into main" with Abort, while an operation is in progress. */
function OpBox() {
  const status = useStore((s) => s.status);
  const op = status?.op;
  if (!op) return null;
  const [verb, a, join, b] = opParts(op);
  const n = conflictPaths(status).length;
  const done = op.kind === 'rebase' ? 'All conflicts resolved. Continue to finish.' : 'All conflicts resolved. Commit to finish.';
  return (
    <div className="op-box" role="status">
      <div className="op-text">{verb} <b>{a}</b> {join} <b>{b}</b></div>
      <div className="op-sub dim">{n > 0 ? `${n} file${n === 1 ? '' : 's'} with conflicts` : done}</div>
      <div className="op-actions">
        <button className="btn" onClick={() => void abortOp()}>Abort {OP_NOUN[op.kind]}</button>
      </div>
    </div>
  );
}

function LiveLine({ changes, now }: { changes: Change[]; now: number }) {
  const changedAt = useStore((s) => s.changedAt);
  const watchPaused = useStore((s) => s.watchPaused);
  const live = new Set(changes.filter((c) => isLive(changedAt[c.path], now)).map((c) => c.path)).size;
  if (watchPaused) {
    return (
      <button className="live-line paused" title={`${watchPaused}. Click to try again.`} onClick={() => void useStore.getState().retryWatch()}>
        <span className="paused-dot" /><span>Live updates paused · Retry</span>
      </button>
    );
  }
  return live > 0 ? (
    <div className="live-line on" role="status">
      <span className="live-dot pulse" /><span>Live · {live} changed in the last minute</span>
    </div>
  ) : null;
}

function NoGit() {
  return (
    <div className="view scm-view">
      <div className="view-head"><div className="vh-row"><span className="vh-title">Changes</span></div></div>
      <div className="empty-state">
        <ArtNoGit />
        <div className="es-title">This folder isn’t a Git repository</div>
        <p className="es-text">Files, search, editing and terminal all work. Git features turn on after you initialize.</p>
        <div className="es-actions">
          <button className="es-btn primary" onClick={() => void useStore.getState().initGit()}>Initialize Git</button>
        </div>
        <p className="es-note">Or open a folder that already is one with ⌘O.</p>
      </div>
    </div>
  );
}

export function SourceControl() {
  const isGit = useStore((s) => s.repo?.git ?? true);
  return isGit ? <GitChanges /> : <NoGit />;
}

function GitChanges() {
  const status = useStore((s) => s.status);
  const stats = useStore((s) => s.lineStats);
  const changedAt = useStore((s) => s.changedAt);
  const now = useNow(anyRecent(changedAt, Date.now()), 10_000);
  const [mode, setMode] = useState<ViewMode>(() => (ls.get(VIEW_MODE_KEY) === 'tree' ? 'tree' : 'cards'));
  const toggleMode = () => { const m = mode === 'tree' ? 'cards' : 'tree'; setMode(m); ls.set(VIEW_MODE_KEY, m); };

  const all = useMemo(() => [...(status?.staged ?? []), ...(status?.unstaged ?? [])], [status]);
  // M18: conflicted files get their own group on top, like VS Code's "Merge Changes".
  const merging = useMemo(() => (status?.unstaged ?? []).filter((c) => c.code === '!'), [status]);
  const others = useMemo(() => (status?.unstaged ?? []).filter((c) => c.code !== '!'), [status]);
  const files = new Set(all.map((c) => c.path)).size;
  let add = 0, del = 0;
  for (const c of status?.staged ?? []) { const l = stats[`i:${c.path}`]; add += l?.added ?? 0; del += l?.removed ?? 0; }
  for (const c of status?.unstaged ?? []) { const l = stats[`w:${c.path}`]; add += l?.added ?? 0; del += l?.removed ?? 0; }

  return (
    <div className="view scm-view">
      <div className="view-head">
        <div className="vh-row">
          <span className="vh-title">Changes</span>
          <span className="vh-sub num">{files} file{files === 1 ? '' : 's'}</span>
          {files > 0 && <span className="vh-stat num"><span className="add">+{add}</span> <span className="del">−{del}</span></span>}
          <div className="vh-actions">
            <button className="icon-btn" title={mode === 'tree' ? 'View as Cards' : 'View as Tree'} onClick={toggleMode}>
              {mode === 'tree' ? <IconViewCards /> : <IconViewTree />}
            </button>
            <button className="icon-btn" title="Refresh" onClick={() => void useStore.getState().refreshStatus()}><IconRefresh /></button>
            <button
              className="icon-btn"
              title="More Actions…"
              aria-label="More Actions"
              onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); void openMoreActions(r.left, r.bottom + 4); }}
            ><IconMore /></button>
          </div>
        </div>
        <LiveLine changes={all} now={now} />
      </div>
      {status?.op && <OpBox />}
      <div className="scroll scm-scroll">
        {merging.length > 0 && <Group title="Merge Changes" changes={merging} staged={false} mode={mode} now={now} merge />}
        {status && status.staged.length > 0 && <Group title="Staged" changes={status.staged} staged mode={mode} now={now} />}
        {others.length > 0 && <Group title={status?.staged.length ? 'Not staged' : 'Changes'} changes={others} staged={false} mode={mode} now={now} />}
        {status && files === 0 && !status.op && (
          <div className="empty-state">
            <ArtClean />
            <div className="es-title">Working tree clean</div>
            <p className="es-text">Nothing to commit. Edits you make<br />will show up here.</p>
            {status.behind > 0 && (
              <button className="es-btn" onClick={() => void useStore.getState().pull()}>Pull {status.behind}</button>
            )}
          </div>
        )}
      </div>
      <Composer />
    </div>
  );
}

function Group({ title, changes, staged, mode, now, merge = false }: { title: string; changes: Change[]; staged: boolean; mode: ViewMode; now: number; merge?: boolean }) {
  const [open, setOpen] = useState(true);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const stats = useStore((s) => s.lineStats);
  const tree = useMemo(() => (mode === 'tree' ? buildTree(changes) : null), [changes, mode]);
  const toggleDir = (p: string) => setCollapsed((prev) => {
    const next = new Set(prev);
    if (next.has(p)) next.delete(p); else next.add(p);
    return next;
  });
  const paths = changes.map((c) => c.path);
  const key = (c: Change) => `${staged ? 'i' : 'w'}:${c.path}`;
  return (
    <div className={`scm-group${merge ? ' merge' : ''}`}>
      <div className="group-head" onClick={() => setOpen(!open)}>
        <span className={`twistie${open ? ' open' : ''}`}><IconChevronRight /></span>
        <span className="gh-title">{title}</span>
        <span className="gh-count num">{changes.length}</span>
        <div className="gh-actions" onClick={(e) => e.stopPropagation()}>
          {staged ? (
            <button className="gh-btn" title="Unstage All Changes" onClick={() => void run(api.unstage(paths))}><IconMinus /> Unstage all</button>
          ) : (
            <>
              {!merge && <button className="gh-btn icon" title="Discard All Changes" aria-label="Discard All Changes" onClick={() => void confirmDiscard(changes)}><IconDiscard /></button>}
              <button className="gh-btn" title="Stage All Changes" onClick={() => void stageChecked(paths)}><IconPlus /> Stage all</button>
            </>
          )}
        </div>
      </div>
      {open && (tree
        ? <div className="scm-tree"><DirChildren node={tree} depth={0} staged={staged} collapsed={collapsed} toggle={toggleDir} /></div>
        : <div className="card-list">
            {[...changes].sort((a, b) => byName(a.path, b.path)).map((c) => (
              <ChangeCard key={c.path} change={c} staged={staged} stat={stats[key(c)]} now={now} />
            ))}
          </div>)}
    </div>
  );
}

function ChangeCard({ change, staged, stat, now }: {
  change: Change; staged: boolean; stat: LineStat | undefined; now: number;
}) {
  const active = useStore((s) => s.activeId === `diff:${staged ? 'i' : 'w'}:${change.path}`);
  const at = useStore((s) => s.changedAt[change.path]);
  const { openDiff, openFile } = useStore.getState();
  const color = gitColorVar(change.code);
  const a = stat?.added ?? null;
  const d = stat?.removed ?? null;
  const dir = dirname(change.path);
  const live = isLive(at, now);
  const tip = `${change.origPath ? `${change.origPath} → ` : ''}${change.path} • ${CODE_TITLE[change.code]}${at != null ? ` • changed ${agoShort(at, now)}` : ''}`;
  return (
    <div
      className={`change-card${active ? ' selected' : ''}${live ? ' live' : ''}`}
      title={tip}
      onClick={() => openDiff(change, staged, true)}
      onDoubleClick={() => openDiff(change, staged, false)}
      onContextMenu={(e) => onChangeMenu(e, change, staged)}
    >
      <button
        className={`cc-check${staged ? ' on' : ''}`}
        role="checkbox"
        aria-checked={staged}
        aria-label={staged ? `Unstage ${basename(change.path)}` : `Stage ${basename(change.path)}`}
        title={staged ? 'Unstage' : 'Stage'}
        onClick={(e) => { e.stopPropagation(); void (staged ? run(api.unstage([change.path])) : stageChecked([change.path])); }}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        {staged && <IconCheck />}
      </button>
      <FileIcon name={change.path} />
      <span className={`cc-name${change.code === 'D' ? ' strike' : ''}`}>{basename(change.path)}</span>
      <span className="cc-dir">{change.origPath ? `from ${change.origPath}` : dir}</span>
      <span className="cc-stat num">
        {a == null && d == null ? (stat ? 'binary' : '') : <><span className="add">+{a ?? 0}</span><span className="del">−{d ?? 0}</span></>}
      </span>
      <span className="cc-code" style={{ color }} title={CODE_TITLE[change.code]}>{CODE_LABEL[change.code]}</span>
      <div className="cc-actions" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <button className="icon-btn" title="Open File" aria-label="Open File" onClick={() => openFile(change.path, { preview: false })}><IconGoToFile /></button>
        {!staged && change.code !== '!' && <button className="icon-btn" title="Discard Changes" aria-label="Discard Changes" onClick={() => void confirmDiscard([change])}><IconDiscard /></button>}
      </div>
    </div>
  );
}

function DirChildren({ node, depth, staged, collapsed, toggle }: {
  node: DirNode; depth: number; staged: boolean; collapsed: Set<string>; toggle: (p: string) => void;
}) {
  const dirs = [...node.dirs.values()].sort((a, b) => byName(a.name, b.name));
  const files = [...node.files].sort((a, b) => byName(basename(a.path), basename(b.path)));
  return (
    <>
      {dirs.map((d) => <DirRow key={d.path} node={d} depth={depth} staged={staged} collapsed={collapsed} toggle={toggle} />)}
      {files.map((c) => <ChangeRow key={c.path} change={c} staged={staged} depth={depth} showDir={false} />)}
    </>
  );
}

function DirRow({ node, depth, staged, collapsed, toggle }: {
  node: DirNode; depth: number; staged: boolean; collapsed: Set<string>; toggle: (p: string) => void;
}) {
  const isOpen = !collapsed.has(node.path);
  const inside = allChanges(node);
  const paths = inside.map((c) => c.path);
  const color = gitColorVar(folderCode(inside));
  return (
    <>
      <div
        className="row dir-row"
        style={{ paddingLeft: 8 + depth * 12 }}
        title={node.path}
        onClick={() => toggle(node.path)}
        onContextMenu={(e) => {
          e.preventDefault();
          openChangeMenu(e.clientX, e.clientY, inside, staged, {
            stage: () => void (staged ? run(api.unstage(paths)) : stageChecked(paths)),
            discard: staged || inside.some((c) => c.code === '!') ? undefined : () => void confirmDiscard(inside),
            folder: true,
          });
        }}
      >
        <span className={`twistie${isOpen ? " open" : ""}`}><IconChevronRight /></span>
        <span className="row-label">{node.name}</span>
        <div className="row-actions" onClick={(e) => e.stopPropagation()}>
          {staged ? (
            <button className="icon-btn" title="Unstage Changes" onClick={() => void run(api.unstage(paths))}><IconMinus /></button>
          ) : (
            <>
              {!inside.some((c) => c.code === '!') && <button className="icon-btn" title="Discard Changes" onClick={() => void confirmDiscard(inside)}><IconDiscard /></button>}
              <button className="icon-btn" title="Stage Changes" onClick={() => void stageChecked(paths)}><IconPlus /></button>
            </>
          )}
        </div>
        <span className="deco-dot" style={{ color }}>●</span>
      </div>
      {isOpen && <DirChildren node={node} depth={depth + 1} staged={staged} collapsed={collapsed} toggle={toggle} />}
    </>
  );
}

function ChangeRow({ change, staged, depth, showDir }: { change: Change; staged: boolean; depth: number; showDir: boolean }) {
  const active = useStore((s) => s.activeId === `diff:${staged ? 'i' : 'w'}:${change.path}`);
  const { openDiff, openFile } = useStore.getState();
  const color = gitColorVar(change.code);
  const tip = `${change.origPath ? `${change.origPath} → ` : ''}${change.path} • ${CODE_TITLE[change.code]}`;
  return (
    <div
      className={`row change-row${active ? ' selected' : ''}`}
      style={{ paddingLeft: 8 + depth * 12 + 16 }}
      title={tip}
      onClick={() => openDiff(change, staged, true)}
      onDoubleClick={() => openDiff(change, staged, false)}
      onContextMenu={(e) => onChangeMenu(e, change, staged)}
    >
      <FileIcon name={change.path} />
      <span className={`row-label${change.code === 'D' ? ' strike' : ''}`} style={{ color }}>{basename(change.path)}</span>
      {showDir ? <span className="row-desc">{dirname(change.path)}</span> : <span className="row-desc" />}
      <div className="row-actions" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <button className="icon-btn" title="Open File" onClick={() => openFile(change.path, { preview: false })}><IconGoToFile /></button>
        {staged ? (
          <button className="icon-btn" title="Unstage Changes" onClick={() => void run(api.unstage([change.path]))}><IconMinus /></button>
        ) : (
          <>
            {change.code !== '!' && <button className="icon-btn" title="Discard Changes" onClick={() => void confirmDiscard([change])}><IconDiscard /></button>}
            <button className="icon-btn" title="Stage Changes" onClick={() => void stageChecked([change.path])}><IconPlus /></button>
          </>
        )}
      </div>
      <span className="deco" style={{ color }} title={CODE_TITLE[change.code]}>{change.code}</span>
    </div>
  );
}
