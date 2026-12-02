import type { ChangeCode, Status } from '../ipc';

export function gitColorVar(code: ChangeCode): string {
  switch (code) {
    case 'M': case 'T': return 'var(--git-modified)';
    case 'A': return 'var(--git-added)';
    case 'U': return 'var(--git-untracked)';
    case 'D': return 'var(--git-deleted)';
    case 'R': case 'C': return 'var(--git-renamed)';
    case '!': return 'var(--git-conflict)';
  }
}

export const CODE_TITLE: Record<ChangeCode, string> = {
  M: 'Modified', A: 'Index Added', D: 'Deleted', R: 'Renamed', C: 'Copied', T: 'Type Changed',
  U: 'Untracked', '!': 'Conflict',
};

let lastStatus: Status | null = null;
let lastMap = new Map<string, ChangeCode>();

/** path → code to decorate the Explorer/tabs with (working-tree code wins, like Cursor). */
export function statusMap(s: Status | null): Map<string, ChangeCode> {
  if (s === lastStatus) return lastMap;
  const m = new Map<string, ChangeCode>();
  if (s) {
    for (const c of s.staged) m.set(c.path, c.code);
    for (const c of s.unstaged) m.set(c.path, c.code);
    for (const c of [...s.staged, ...s.unstaged]) if (c.code === '!') m.set(c.path, '!');
  }
  lastStatus = s;
  lastMap = m;
  return m;
}
