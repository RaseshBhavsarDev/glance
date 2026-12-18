// 1.0 commit box & branches: fetch, undo last commit, amend state, repo identity, branch create/rename/delete.
// Shared by SourceControl (commit box), BranchPicker, TitleBar, the native menu and the command palette.
import { create } from 'zustand';
import { api, errText, type Identity } from './ipc';
import { useStore } from './store';
import { setting } from './settings';

/** A commit that failed for want of an identity; retried after "Save for this repo". */
export interface PendingCommit { message: string; stageAll: boolean; amend: boolean; push: boolean }

interface GitUi {
  fetching: boolean;
  /** "Amend last commit" switch; `draft` is the message to restore when it's turned off. */
  amend: boolean;
  draft: string;
  identity: Identity | null;
  needIdentity: PendingCommit | null;
  /** "Set for this repo only…" from the identity popover: the per-repo form without a pending commit. */
  identityForm: boolean;
  /** How the branch picker opens: switch (default) or straight into "new branch name". */
  branchMode: 'switch' | 'create';
}
export const useGit = create<GitUi>(() => ({
  fetching: false, amend: false, draft: '', identity: null, needIdentity: null, identityForm: false, branchMode: 'switch',
}));

// ---- Commit message: Subject + Body (one string in the store, so drafts/amend/undo keep working) ----
/** Split a message into its subject (first line) and body (after the blank separator line). */
export function splitMessage(m: string): { subject: string; body: string } {
  const i = m.indexOf('\n');
  if (i < 0) return { subject: m, body: '' };
  const rest = m.slice(i + 1);
  return { subject: m.slice(0, i), body: rest.startsWith('\n') ? rest.slice(1) : rest };
}
/** Join while editing (keeps the body as typed). */
export const joinMessage = (subject: string, body: string) => (body ? `${subject}\n\n${body}` : subject);
/** What is sent to git: subject + "\n\n" + body, trimmed; no body when it's empty. */
export function finalMessage(m: string): string {
  const { subject: s, body: b } = splitMessage(m);
  const subj = s.trim(), body = b.replace(/^\s*\n/, '').replace(/\s+$/, '');
  return body.trim() ? `${subj}\n\n${body}` : subj;
}

const subject = (m: string) => {
  const s = m.trim().split('\n')[0];
  return s.length > 60 ? `${s.slice(0, 57)}…` : s;
};

// ---- Fetch ----
let lastFetch = 0;
/** Fetch from all remotes, then refresh ahead/behind. `quiet`: no error toast (focus fetch). */
export async function fetchNow(quiet = false) {
  const s = useStore.getState();
  if (!s.repo?.git || useGit.getState().fetching) return;
  lastFetch = Date.now();
  useGit.setState({ fetching: true });
  try {
    await api.fetch();
  } catch (e) {
    if (!quiet) s.toast(errText(e), 'error');
  } finally {
    useGit.setState({ fetching: false });
  }
  await useStore.getState().refreshStatus();
}

/** Fetch when the window gains focus (setting fetchOnFocus), at most once a minute. Returns cleanup. */
export function installFetchOnFocus(): () => void {
  const onFocus = () => {
    if (!setting('fetchOnFocus')) return;
    if (Date.now() - lastFetch < 60_000) return;
    const st = useStore.getState().status;
    if (!st || !st.hasCommits) return;
    void fetchNow(true);
  };
  window.addEventListener('focus', onFocus);
  return () => window.removeEventListener('focus', onFocus);
}

// ---- Amend ----
export async function setAmend(on: boolean) {
  const s = useStore.getState();
  const g = useGit.getState();
  if (on === g.amend) return;
  if (on) {
    if (!s.status?.hasCommits) return;
    let msg: string;
    try { msg = await api.commitMessage('HEAD'); } catch { return; /* toasted */ }
    useGit.setState({ amend: true, draft: s.commitMessage });
    s.setCommitMessage(msg.replace(/\s+$/, ''));
  } else {
    useGit.setState({ amend: false, draft: '' });
    s.setCommitMessage(g.draft);
  }
}

// ---- Undo last commit ----
export async function undoLastCommit() {
  const s = useStore.getState();
  if (!s.repo?.git || !s.status?.hasCommits) return;
  let msg: string;
  try { msg = await api.undoLastCommit(); } catch { await s.refreshStatus(); return; /* toasted */ }
  useGit.setState({ amend: false, draft: '' });
  s.setCommitMessage(msg.replace(/\s+$/, ''));
  s.toast(`Undid commit “${subject(msg)}”. Its changes are staged.`, 'info');
  await s.refreshStatus();
  s.showView('scm');
  setTimeout(() => (document.querySelector('.commit-input') as HTMLTextAreaElement | null)?.focus(), 0);
}

// ---- Identity (read-only, except the per-repo fix after a failed commit) ----
export async function loadIdentity() {
  try { useGit.setState({ identity: await api.gitIdentity() }); } catch { useGit.setState({ identity: null }); }
}

/** Open this repo's .git/config in an editor tab (a plain repo-relative path; reveal in Finder as a fallback). */
export function openRepoGitConfig() {
  const s = useStore.getState();
  if (!s.repo?.git) return;
  try { s.openFile('.git/config', { preview: false }); } catch { void api.revealInFinder('.git/config').catch(() => {}); }
}

export async function copyIdentity() {
  const id = useGit.getState().identity;
  if (!id?.name || !id.email) return;
  try { await navigator.clipboard.writeText(`${id.name} <${id.email}>`); useStore.getState().toast('Copied identity', 'info'); }
  catch { useStore.getState().toast('Could not copy to the clipboard', 'error'); }
}

// ---- Branches ----
export function openNewBranch() {
  const s = useStore.getState();
  if (!s.repo?.git) return;
  useGit.setState({ branchMode: 'create' });
  s.setOverlay('branch');
}

export async function createBranch(name: string) {
  const s = useStore.getState();
  const n = name.trim();
  if (!n) { s.toast('Please provide a branch name.', 'info'); return false; }
  try { await api.branchCreate(n, null, true); } catch { return false; /* toasted */ }
  s.setOverlay(null);
  s.toast(`Switched to a new branch “${n}”`, 'info');
  await s.refreshStatus();
  return true;
}

export async function renameBranch(from: string, to: string) {
  const s = useStore.getState();
  const n = to.trim();
  if (!n) { s.toast('Please provide a branch name.', 'info'); return false; }
  if (n === from) { s.setOverlay(null); return true; }
  try { await api.branchRename(from, n); } catch { return false; /* toasted */ }
  s.setOverlay(null);
  s.toast(`Renamed “${from}” to “${n}”`, 'info');
  await s.refreshStatus();
  return true;
}

export async function deleteBranch(name: string) {
  const s = useStore.getState();
  s.setOverlay(null);
  try {
    await api.branchDelete(name, false);
  } catch (e) {
    if (!/not fully merged/i.test(errText(e))) { s.toast(errText(e), 'error'); return; }
    const r = await s.ask({
      title: `The branch “${name}” is not fully merged.`,
      detail: 'Its commits that aren’t on another branch will no longer be reachable. Delete it anyway?',
      buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'force', label: 'Delete Anyway', primary: true, danger: true }],
    });
    if (r !== 'force') return;
    try { await api.branchDelete(name, true); } catch (e2) { s.toast(errText(e2), 'error'); return; }
  }
  s.toast(`Deleted branch “${name}”`, 'info');
  await s.refreshStatus();
}

/** Commands for the command palette (if/when one lists them). */
export const gitCommands: { id: string; label: string; run: () => void }[] = [
  { id: 'git.fetch', label: 'Git: Fetch', run: () => void fetchNow() },
  { id: 'git.undoLastCommit', label: 'Git: Undo Last Commit', run: () => void undoLastCommit() },
  { id: 'git.createBranch', label: 'Git: Create Branch…', run: openNewBranch },
];
