// M20: several possible definitions → a short list under the name (↑↓, Enter, Esc, click).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { openHit, useDefPick } from '../editor/goToDefinition';
import { FileIcon } from '../fileIcons';

const base = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const dir = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

export function DefinitionPicker() {
  const pick = useDefPick((s) => s.pick);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Keep the list on screen: flip above the name when there's no room below.
  useLayoutEffect(() => {
    if (!pick || !box.current) { setPos(null); return; }
    const r = box.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(pick.x, window.innerWidth - r.width - 8));
    let top = pick.y;
    if (top + r.height > window.innerHeight - 8) top = Math.max(8, pick.y - r.height - 28);
    setPos({ left, top });
  }, [pick?.x, pick?.y, pick?.hits.length]);

  useEffect(() => {
    if (!pick) return;
    const close = () => useDefPick.setState({ pick: null });
    const onKey = (e: KeyboardEvent) => {
      const p = useDefPick.getState().pick;
      if (!p) return;
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); e.stopPropagation();
        const n = p.hits.length;
        useDefPick.setState({ pick: { ...p, sel: (p.sel + (e.key === 'ArrowDown' ? 1 : n - 1)) % n } });
      } else if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        openHit(p.hits[p.sel], p.name, p.from);
      } else return;
    };
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) close(); };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('resize', close);
    };
  }, [pick != null]);

  if (!pick) return null;
  return (
    <div
      ref={box}
      className="def-pick"
      role="listbox"
      aria-label={`Definitions of ${pick.name}`}
      style={pos ? { left: pos.left, top: pos.top } : { left: pick.x, top: pick.y, visibility: 'hidden' }}
    >
      <div className="dp-head"><b>{pick.name}</b><span>· {pick.hits.length} definitions</span><span className="dp-esc">Esc</span></div>
      <div className="dp-list">
        {pick.hits.map((h, i) => (
          <div
            key={`${h.path}:${h.line}`}
            role="option"
            aria-selected={i === pick.sel}
            className={`dp-item${i === pick.sel ? ' sel' : ''}`}
            onMouseEnter={() => useDefPick.setState({ pick: { ...pick, sel: i } })}
            onClick={() => openHit(h, pick.name, pick.from)}
          >
            <span className="dp-icon"><FileIcon name={base(h.path)} /></span>
            <span className="dp-file">{base(h.path)} <span className="dp-dir">{dir(h.path)}</span></span>
            <span className="dp-line">{h.line}</span>
            <span className="dp-text">{h.text}</span>
          </div>
        ))}
      </div>
      <div className="dp-foot"><span>↑↓ move</span><span>Enter open</span><span>Esc close</span></div>
    </div>
  );
}
