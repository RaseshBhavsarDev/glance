import { useLayoutEffect, useRef, useState } from 'react';

export type MenuItem = { label: string; hint?: string; run: () => void } | 'sep';

/** Small HTML context menu: arrow keys + Enter, Esc / click outside closes. */
export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [sel, setSel] = useState(-1);
  const actionable = items.map((it, i) => (it === 'sep' ? -1 : i)).filter((i) => i >= 0);

  useLayoutEffect(() => {
    const el = ref.current!;
    const r = el.getBoundingClientRect();
    setPos({
      x: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)),
      y: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)),
    });
    el.focus();
  }, [x, y]);

  const run = (i: number) => {
    const it = items[i];
    if (!it || it === 'sep') return;
    onClose();
    it.run();
  };

  const onKey = (e: React.KeyboardEvent) => {
    const k = e.key;
    if (k === 'Escape' || k === 'Tab') { e.preventDefault(); onClose(); return; }
    if (k === 'ArrowDown' || k === 'ArrowUp') {
      e.preventDefault();
      const cur = actionable.indexOf(sel);
      const n = actionable.length;
      const next = cur < 0 ? (k === 'ArrowDown' ? 0 : n - 1) : (cur + (k === 'ArrowDown' ? 1 : -1) + n) % n;
      setSel(actionable[next]);
      return;
    }
    if (k === 'Enter' || k === ' ') { e.preventDefault(); run(sel); }
    e.stopPropagation();
  };

  return (
    <div
      className="ctx-backdrop"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onContextMenu={(e) => { e.preventDefault(); if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={ref}
        className="ctx-menu"
        role="menu"
        tabIndex={-1}
        style={{ left: pos.x, top: pos.y }}
        onKeyDown={onKey}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onClose(); }}
      >
        {items.map((it, i) => (it === 'sep'
          ? <div key={i} className="ctx-sep" role="separator" />
          : (
            <div
              key={i}
              role="menuitem"
              className={`ctx-item${sel === i ? ' selected' : ''}`}
              onMouseEnter={() => setSel(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => run(i)}
            >
              <span>{it.label}</span>
              {it.hint && <span className="ctx-hint">{it.hint}</span>}
            </div>
          )))}
      </div>
    </div>
  );
}
