// M19: ANSI SGR colour codes (as pm2 / Node / most loggers write them) → styled segments.
// Other escape sequences (cursor moves, OSC titles/links) are dropped.

export interface Seg { text: string; cls: string; style?: string }

interface Pen { fg: number | string | null; bg: number | string | null; bold: boolean; dim: boolean; italic: boolean; under: boolean; inverse: boolean }
const blank = (): Pen => ({ fg: null, bg: null, bold: false, dim: false, italic: false, under: false, inverse: false });

// eslint-disable-next-line no-control-regex
const ESC_RE = /\x1b(?:\[([0-?]*)[ -/]*([@-~])|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[@-_])/g;

/** xterm 256-colour palette entry (16–255) as a CSS colour. 0–15 use theme classes instead. */
function xterm256(n: number): string {
  if (n >= 232) { const v = 8 + (n - 232) * 10; return `rgb(${v},${v},${v})`; }
  const i = n - 16, c = [0, 95, 135, 175, 215, 255];
  return `rgb(${c[Math.floor(i / 36)]},${c[Math.floor(i / 6) % 6]},${c[i % 6]})`;
}

function applySgr(pen: Pen, params: string) {
  const p = params === '' ? [0] : params.split(/[;:]/).map((x) => (x === '' ? 0 : Number(x)));
  for (let i = 0; i < p.length; i++) {
    const n = p[i];
    if (n === 0) Object.assign(pen, blank());
    else if (n === 1) pen.bold = true;
    else if (n === 2) pen.dim = true;
    else if (n === 3) pen.italic = true;
    else if (n === 4) pen.under = true;
    else if (n === 7) pen.inverse = true;
    else if (n === 22) { pen.bold = false; pen.dim = false; }
    else if (n === 23) pen.italic = false;
    else if (n === 24) pen.under = false;
    else if (n === 27) pen.inverse = false;
    else if (n >= 30 && n <= 37) pen.fg = n - 30;
    else if (n >= 90 && n <= 97) pen.fg = n - 90 + 8;
    else if (n === 39) pen.fg = null;
    else if (n >= 40 && n <= 47) pen.bg = n - 40;
    else if (n >= 100 && n <= 107) pen.bg = n - 100 + 8;
    else if (n === 49) pen.bg = null;
    else if (n === 38 || n === 48) {
      let col: number | string | null = null;
      if (p[i + 1] === 5 && p[i + 2] != null) { const k = p[i + 2]; col = k < 16 ? k : xterm256(k); i += 2; }
      else if (p[i + 1] === 2 && p[i + 4] != null) { col = `rgb(${p[i + 2]},${p[i + 3]},${p[i + 4]})`; i += 4; }
      if (n === 38) pen.fg = col; else pen.bg = col;
    }
  }
}

function penToSeg(pen: Pen, text: string): Seg {
  const cls: string[] = [];
  const style: string[] = [];
  const [fg, bg] = pen.inverse ? [pen.bg ?? 'inv-fg', pen.fg ?? 'inv-bg'] : [pen.fg, pen.bg];
  if (typeof fg === 'number') cls.push(`a-f${fg}`); else if (fg === 'inv-fg') cls.push('a-finv'); else if (fg) style.push(`color:${fg}`);
  if (typeof bg === 'number') cls.push(`a-b${bg}`); else if (bg === 'inv-bg') cls.push('a-binv'); else if (bg) style.push(`background:${bg}`);
  if (pen.bold) cls.push('a-bold');
  if (pen.dim) cls.push('a-dim');
  if (pen.italic) cls.push('a-it');
  if (pen.under) cls.push('a-ul');
  return { text, cls: cls.join(' '), style: style.length ? style.join(';') : undefined };
}

/** Split a line into styled segments; their texts joined give the line without escape codes. */
export function parseAnsi(line: string): Seg[] {
  if (!line.includes('\x1b')) return [{ text: line, cls: '' }];
  const out: Seg[] = [];
  const pen = blank();
  let last = 0;
  ESC_RE.lastIndex = 0;
  for (let m = ESC_RE.exec(line); m; m = ESC_RE.exec(line)) {
    if (m.index > last) out.push(penToSeg(pen, line.slice(last, m.index)));
    if (m[2] === 'm') applySgr(pen, m[1] ?? '');
    last = ESC_RE.lastIndex;
  }
  if (last < line.length) out.push(penToSeg(pen, line.slice(last)));
  return out;
}

export const stripAnsi = (line: string) => (line.includes('\x1b') ? line.replace(ESC_RE, '') : line);
