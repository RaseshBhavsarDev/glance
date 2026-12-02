import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { FileIcon } from '../icons';
import { Palette } from './Palette';
import { gitColorVar, statusMap } from '../views/git';

interface Hit { path: string; score: number; nameIdx: number[]; dirIdx: number[] }

/** Subsequence match; returns score (higher is better) and matched indices, or null. */
function subseq(q: string, s: string): { score: number; idx: number[] } | null {
  const lower = s.toLowerCase();
  const idx: number[] = [];
  let score = 0, prev = -2, j = 0;
  for (let i = 0; i < q.length; i++) {
    const c = q[i];
    if (c === ' ') continue;
    const k = lower.indexOf(c, j);
    if (k < 0) return null;
    let bonus = 1;
    if (k === prev + 1) bonus += 5;                                   // consecutive
    if (k === 0 || '/._- '.includes(s[k - 1])) bonus += 4;            // word start
    else if (s[k] !== lower[k] && s[k - 1] === lower[k - 1]) bonus += 3; // camelCase hump
    score += bonus;
    idx.push(k);
    prev = k;
    j = k + 1;
  }
  return { score: score - idx[0] * 0.05, idx };
}

function score(q: string, path: string): Hit | null {
  const slash = path.lastIndexOf('/');
  const name = path.slice(slash + 1);
  const n = subseq(q, name);
  if (n) {
    const exact = name.toLowerCase() === q ? 50 : name.toLowerCase().startsWith(q) ? 20 : 0;
    return { path, score: 100 + n.score + exact - path.length * 0.01, nameIdx: n.idx, dirIdx: [] };
  }
  const full = subseq(q, path);
  if (!full) return null;
  const off = slash + 1;
  return {
    path,
    score: full.score - path.length * 0.01,
    nameIdx: full.idx.filter((i) => i >= off).map((i) => i - off),
    dirIdx: full.idx.filter((i) => i < off),
  };
}

function Hl({ text, idx }: { text: string; idx: number[] }) {
  if (!idx.length) return <>{text}</>;
  const set = new Set(idx);
  const out: JSX.Element[] = [];
  for (let i = 0; i < text.length; i++) {
    out.push(set.has(i) ? <b key={i} className="hl">{text[i]}</b> : <span key={i}>{text[i]}</span>);
  }
  return <>{out}</>;
}

export function QuickOpen() {
  const files = useStore((s) => s.files);
  const tabs = useStore((s) => s.tabs);
  const status = useStore((s) => s.status);
  const codes = statusMap(status);
  const { setOverlay, openFile } = useStore.getState();
  const [q, setQ] = useState('');

  const hits = useMemo<Hit[]>(() => {
    const query = q.trim().toLowerCase();
    if (!query) {
      // Changed files first, then recently opened (tabs), then the first files.
      const changed = [...codes.keys()].filter((p) => codes.get(p) !== 'D').sort();
      const recent = tabs.filter((t) => t.kind === 'file').map((t) => t.path).reverse();
      const seen = new Set<string>();
      return [...changed, ...recent, ...files].filter((p) => (seen.has(p) ? false : (seen.add(p), true))).slice(0, 50)
        .map((path) => ({ path, score: 0, nameIdx: [], dirIdx: [] }));
    }
    const out: Hit[] = [];
    for (const f of files) { const h = score(query, f); if (h) { if (codes.has(f)) h.score += 8; out.push(h); } }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, 50);
  }, [q, files, tabs, codes]);

  return (
    <Palette
      placeholder="Search files by name"
      query={q}
      onQuery={setQ}
      empty="No matching results"
      footer={<><span>↵ open</span><span>esc close</span><span className="pf-right">changed files first</span></>}
      onClose={() => setOverlay(null)}
      onPick={(i) => { setOverlay(null); openFile(hits[i].path, { preview: true }); }}
      items={hits.map((h) => {
        const slash = h.path.lastIndexOf('/');
        return {
          key: h.path,
          render: (
            <>
              <FileIcon name={h.path} />
              <span className="pi-label"><Hl text={h.path.slice(slash + 1)} idx={h.nameIdx} /></span>
              <span className="pi-desc"><Hl text={slash >= 0 ? h.path.slice(0, slash) : ''} idx={h.dirIdx} /></span>
              {codes.has(h.path) && <span className="pi-code" style={{ color: gitColorVar(codes.get(h.path)!) }}>{codes.get(h.path)}</span>}
            </>
          ),
        };
      })}
    />
  );
}
