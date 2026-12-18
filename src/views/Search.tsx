import { useEffect, useMemo, useRef } from 'react';
import { useStore, basename, dirname } from '../store';
import { api, type SearchFile, type SearchMatch, type SearchOpts } from '../ipc';
import { FileIcon, IconChevronRight } from '../icons';
import { ROW_HEIGHT, useWindow } from './useWindow';
import { ArtNoResults } from './EmptyArt';

const MAX_RENDERED_MATCHES = 2000;
type Row = { f: SearchFile; m: SearchMatch | null };

function buildRegex(query: string, o: SearchOpts): RegExp | null {
  if (!query) return null;
  try {
    let src = o.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (o.wholeWord) src = `\\b(?:${src})\\b`;
    return new RegExp(src, o.caseSensitive ? 'g' : 'gi');
  } catch {
    return null;
  }
}

function Highlighted({ text, re }: { text: string; re: RegExp | null }) {
  // Trim long leading whitespace and keep the first match visible.
  const trimmed = text.replace(/^\s+/, '');
  if (!re) return <>{trimmed}</>;
  re.lastIndex = 0;
  const parts: (string | JSX.Element)[] = [];
  let last = 0, m: RegExpExecArray | null, n = 0;
  let firstStart = -1;
  while ((m = re.exec(trimmed)) && n < 50) {
    if (m[0].length === 0) { re.lastIndex++; continue; }
    if (firstStart < 0) firstStart = m.index;
    parts.push(trimmed.slice(last, m.index));
    parts.push(<mark key={n++}>{m[0]}</mark>);
    last = m.index + m[0].length;
  }
  parts.push(trimmed.slice(last));
  if (firstStart > 40 && typeof parts[0] === 'string') parts[0] = '…' + parts[0].slice(firstStart - 30);
  return <>{parts}</>;
}

export function SearchView() {
  const search = useStore((s) => s.search);
  const repo = useStore((s) => s.repo);
  const setSearch = useStore((s) => s.setSearch);
  const openFile = useStore((s) => s.openFile);
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  const { query, opts, result, loading, collapsed } = search;

  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);

  useEffect(() => {
    if (!repo) return;
    const my = ++seq.current;
    if (!query) { setSearch({ result: null, loading: false }); return; }
    const timer = setTimeout(async () => {
      setSearch({ loading: true });
      try {
        const r = await api.search(query, opts);
        if (my === seq.current) setSearch({ result: r, loading: false, collapsed: {} });
      } catch {
        if (my === seq.current) setSearch({ loading: false });
      }
    }, 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, opts.caseSensitive, opts.regex, opts.wholeWord, repo]);

  const re = useMemo(() => buildRegex(query, opts), [query, opts]);
  const total = result ? result.files.reduce((n, f) => n + f.matches.length, 0) : 0;
  // Flattened rows (file headers + match lines), capped; only the visible window is rendered.
  const rows = useMemo(() => {
    const out: Row[] = [];
    let n = 0;
    for (const f of result?.files ?? []) {
      if (n >= MAX_RENDERED_MATCHES) break;
      out.push({ f, m: null });
      if (collapsed[f.path]) continue;
      for (const m of f.matches) {
        if (n++ >= MAX_RENDERED_MATCHES) break;
        out.push({ f, m });
      }
    }
    return out;
  }, [result, collapsed]);
  const win = useWindow(rows.length);
  const toggle = (k: keyof SearchOpts) => setSearch({ opts: { ...opts, [k]: !opts[k] } });

  return (
    <div className="view">
      <div className="search-box view-first">
        <div className="input-wrap">
          <input
            ref={input}
            className="search-input"
            placeholder="Search"
            value={query}
            spellCheck={false}
            onChange={(e) => setSearch({ query: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Escape') setSearch({ query: '' }); }}
          />
          <div className="input-toggles">
            <button className={`toggle${opts.caseSensitive ? ' on' : ''}`} title="Match Case" onClick={() => toggle('caseSensitive')}>Aa</button>
            <button className={`toggle${opts.wholeWord ? ' on' : ''}`} title="Match Whole Word" onClick={() => toggle('wholeWord')}><u>ab</u></button>
            <button className={`toggle${opts.regex ? ' on' : ''}`} title="Use Regular Expression" onClick={() => toggle('regex')}>.*</button>
          </div>
        </div>
      </div>
      {loading && <div className="progress-bar" />}
      {result && total === 0 && (
        <div className="empty-state compact">
          <ArtNoResults />
          <div className="es-title">No results for ‘{query}’</div>
          <p className="es-text">
            {opts.caseSensitive || opts.wholeWord || opts.regex
              ? 'Check the spelling, or turn off Match Case, Whole Word or Regex.'
              : 'Check the spelling, or try a shorter part of the name.'}
          </p>
        </div>
      )}
      {result && total > 0 && (
        <div className="search-summary">
          {`${total} result${total === 1 ? '' : 's'} in ${result.files.length} file${result.files.length === 1 ? '' : 's'}`}
          {result.truncated && ' — results truncated, refine your search'}
        </div>
      )}
      <div className="tree scroll" ref={win.ref}>
        <div style={{ height: win.totalHeight, position: 'relative' }}>
          {rows.slice(win.start, win.end).map(({ f, m }, j) => {
            const top = (win.start + j) * ROW_HEIGHT;
            if (!m) {
              const isCollapsed = !!collapsed[f.path];
              return (
                <div
                  key={f.path}
                  className="row"
                  style={{ position: 'absolute', top, left: 0, right: 0, paddingLeft: 8 }}
                  title={f.path}
                  onClick={() => setSearch({ collapsed: { ...collapsed, [f.path]: !isCollapsed } })}
                >
                  <span className={`twistie${isCollapsed ? "" : " open"}`}><IconChevronRight /></span>
                  <FileIcon name={f.path} />
                  <span className="row-label">{basename(f.path)}</span>
                  <span className="row-desc">{dirname(f.path)}</span>
                  <span className="count-badge">{f.matches.length}</span>
                </div>
              );
            }
            return (
              <div
                key={`${f.path}:${win.start + j}`}
                className="row match-row"
                style={{ position: 'absolute', top, left: 0, right: 0, paddingLeft: 38 }}
                title={`${m.line}: ${m.text}`}
                onClick={() => openFile(f.path, { preview: true, line: m.line })}
                onDoubleClick={() => openFile(f.path, { preview: false, line: m.line })}
              >
                <span className="row-label match-text"><Highlighted text={m.text} re={re} /></span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
