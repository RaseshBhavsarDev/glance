// Pure text logic for hunk & line staging (1.0). No CodeMirror imports: chunk positions come in
// through a minimal `LineDoc` interface (a CodeMirror `Text` satisfies it).
//
// Model: a diff has side A (original) and side B (modified). Unstaged diff: A = index,
// B = worktree. Staged diff: A = HEAD, B = index. Either way the result is the new *index* text.
//   stage   (unstaged diff): start from A, apply the picked changes toward B.
//   unstage (staged diff):   start from B, revert the picked changes back to A.
//
// Texts are handled as lines split on \r\n|\r|\n and re-joined with one EOL, so a missing
// trailing newline is simply a last line that is not "" (and a trailing newline is a final "").
//
// LINE-SELECTION RULE (positional pairing). Inside a hunk, removed line k (A side) is paired
// with added line k (B side).
//   - An added line is picked iff it is selected.
//   - A removed line is picked iff it is selected directly (original pane of the split view),
//     or its paired added line is selected. Removed lines with no partner (the hunk removes
//     more than it adds) are picked only when every added line of the hunk is selected.
//   - A pure deletion hunk (nothing added) is picked when the selection on the modified side
//     spans the point where the lines were removed (the lines just above and below it).
// Within a hunk the output keeps pair order: for each k, A[k] (if kept) then B[k] (if kept).
// Picking every line of a hunk is exactly "stage / unstage hunk".

/** 0-based half-open line ranges of one changed block. */
export interface Hunk { a0: number; a1: number; b0: number; b1: number }

export interface LineDoc { length: number; lines: number; lineAt(pos: number): { number: number; from: number } }

export interface Picks { a: Set<number>; b: Set<number> }

export const splitLines = (t: string): string[] => t.split(/\r\n|\r|\n/);

/** EOL to write back: CRLF if the text uses it, else LF. */
export const eolOf = (t: string): string => (t.includes('\r\n') ? '\r\n' : '\n');

/** Line range of a document range [from, to), where `to` may be one past the end of the doc. */
function lineRange(doc: LineDoc, from: number, to: number): [number, number] {
  const l0 = doc.lineAt(Math.min(from, doc.length)).number - 1;
  if (to <= from) return [l0, l0];
  return [l0, to > doc.length ? doc.lines : doc.lineAt(to).number - 1];
}

/** Convert a @codemirror/merge chunk (line-aligned, toA/toB one past the last line) to a Hunk. */
export function hunkFromChunk(c: { fromA: number; toA: number; fromB: number; toB: number }, a: LineDoc, b: LineDoc): Hunk {
  const [a0, a1] = lineRange(a, c.fromA, c.toA);
  const [b0, b1] = lineRange(b, c.fromB, c.toB);
  return { a0, a1, b0, b1 };
}

/** Lines touched by non-empty selection ranges (a range ending at column 0 excludes that line). */
export function selectedLines(ranges: readonly { from: number; to: number }[], doc: LineDoc): Set<number> {
  const out = new Set<number>();
  for (const r of ranges) {
    if (r.from === r.to) continue;
    const s = doc.lineAt(r.from).number - 1;
    const endLine = doc.lineAt(r.to);
    const e = endLine.number - 1 - (endLine.from === r.to && r.to > r.from && endLine.number - 1 > s ? 1 : 0);
    for (let i = s; i <= e; i++) out.add(i);
  }
  return out;
}

/** Every line of the given hunks (stage / unstage whole hunks). */
export function pickHunks(hunks: Hunk[]): Picks {
  const p: Picks = { a: new Set(), b: new Set() };
  for (const h of hunks) {
    for (let i = h.a0; i < h.a1; i++) p.a.add(i);
    for (let j = h.b0; j < h.b1; j++) p.b.add(j);
  }
  return p;
}

/** Apply the line-selection rule (see top of file). `selA` is empty outside the split view. */
export function pickFromSelection(hunks: Hunk[], selA: Set<number>, selB: Set<number>, linesB: number): Picks {
  const p: Picks = { a: new Set(), b: new Set() };
  for (const h of hunks) {
    const nA = h.a1 - h.a0, nB = h.b1 - h.b0;
    let allB = nB > 0;
    for (let j = h.b0; j < h.b1; j++) { if (selB.has(j)) p.b.add(j); else allB = false; }
    let spans = false;
    if (nB === 0) {
      const above = h.b0 - 1, below = Math.min(h.b0, linesB - 1);
      spans = (above < 0 || selB.has(above)) && (below <= above || selB.has(below));
      if (above < 0 && below < 0) spans = false;
    }
    for (let k = 0; k < nA; k++) {
      const i = h.a0 + k;
      const picked = selA.has(i) || (k < nB ? selB.has(h.b0 + k) : nB > 0 ? allB : spans);
      if (picked) p.a.add(i);
    }
  }
  return p;
}

export const hasPicks = (p: Picks) => p.a.size > 0 || p.b.size > 0;

/**
 * New index text. `mode` 'stage': base A, picked changes applied (picked A lines dropped, picked
 * B lines inserted). 'unstage': base B, picked changes reverted (picked B lines dropped, picked
 * A lines restored). Lines outside hunks are equal on both sides.
 */
export function applyPicks(a: string, b: string, hunks: Hunk[], picks: Picks, mode: 'stage' | 'unstage', eol = eolOf(mode === 'stage' ? a : b)): string {
  const A = splitLines(a), B = splitLines(b);
  const keepA = (i: number) => (mode === 'stage' ? !picks.a.has(i) : picks.a.has(i));
  const keepB = (j: number) => (mode === 'stage' ? picks.b.has(j) : !picks.b.has(j));
  const out: string[] = [];
  let pos = 0;
  for (const h of [...hunks].sort((x, y) => x.a0 - y.a0)) {
    for (; pos < h.a0; pos++) out.push(A[pos]);
    const nA = h.a1 - h.a0, nB = h.b1 - h.b0;
    for (let k = 0; k < Math.max(nA, nB); k++) {
      if (k < nA && keepA(h.a0 + k)) out.push(A[h.a0 + k]);
      if (k < nB && keepB(h.b0 + k)) out.push(B[h.b0 + k]);
    }
    pos = h.a1;
  }
  for (; pos < A.length; pos++) out.push(A[pos]);
  return out.join(eol);
}
