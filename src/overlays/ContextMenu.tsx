import { useLayoutEffect, useRef, useState } from 'react';

export type MenuItem =
  | { label: string; hint?: string; run: () => void; disabled?: boolean }
  | { label: string; submenu: MenuItem[]; disabled?: boolean } // one level, e.g. ⋯ › Stash
  | 'sep';

const enabled = (it: MenuItem | undefined) => !!it && it !== 'sep' && !it.disabled;

/** Small HTML context menu: arrow keys + Enter, → / ← for a submenu, Esc / click outside closes. */
export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);
  const rows = useRef<(HTMLDivElement | null)[]>([]);
  const [pos, setPos] = useState({ x, y });
  const [sel, setSel] = useState(-1);
  // Open submenu: index of its parent row, the selected row inside it, and where it sits.
  const [sub, setSub] = useState<{ at: number; sel: number; x: number; y: number } | null>(null);
  const subItems = sub ? (items[sub.at] as { submenu: MenuItem[] }).submenu : null;

  useLayoutEffect(() => {
    const el = ref.current!;
    const r = el.getBoundingClientRect();
    setPos({
      x: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)),
      y: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)),
    });
    el.focus();
  }, [x, y]);

  // Keep the submenu on screen (flip to the left of the menu if needed).
  useLayoutEffect(() => {
    const el = subRef.current;
    if (!el || !sub) return;
    const r = el.getBoundingClientRect();
    const menu = ref.current!.getBoundingClientRect();
    const nx = sub.x + r.width > window.innerWidth - 4 ? Math.max(4, menu.left - r.width + 2) : sub.x;
    const ny = Math.max(4, Math.min(sub.y, window.innerHeight - r.height - 4));
    if (nx !== sub.x || ny !== sub.y) setSub({ ...sub, x: nx, y: ny });
  }, [sub]);

  const openSub = (i: number, selFirst: boolean) => {
    const it = items[i];
    if (!enabled(it) || !('submenu' in (it as object))) return;
    const row = rows.current[i]?.getBoundingClientRect();
    if (!row) return;
    const first = (it as { submenu: MenuItem[] }).submenu.findIndex(enabled);
    setSub({ at: i, sel: selFirst ? first : -1, x: row.right - 2, y: row.top - 5 });
  };

  const run = (list: MenuItem[], i: number) => {
    const it = list[i];
    if (!enabled(it) || !('run' in (it as object))) return;
    onClose();
    (it as { run: () => void }).run();
  };

  const move = (list: MenuItem[], cur: number, down: boolean) => {
    const act = list.map((it, i) => (enabled(it) ? i : -1)).filter((i) => i >= 0);
    if (!act.length) return -1;
    const k = act.indexOf(cur);
    const n = act.length;
    return act[k < 0 ? (down ? 0 : n - 1) : (k + (down ? 1 : -1) + n) % n];
  };

  const onKey = (e: React.KeyboardEvent) => {
    const k = e.key;
    e.stopPropagation();
    if (k === 'Escape' && sub) { e.preventDefault(); setSub(null); return; }
    if (k === 'Escape' || k === 'Tab') { e.preventDefault(); onClose(); return; }
    if (sub && subItems) {
      if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); setSub({ ...sub, sel: move(subItems, sub.sel, k === 'ArrowDown') }); return; }
      if (k === 'ArrowLeft') { e.preventDefault(); setSub(null); return; }
      if (k === 'Enter' || k === ' ') { e.preventDefault(); run(subItems, sub.sel); }
      return;
    }
    if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); setSel(move(items, sel, k === 'ArrowDown')); return; }
    if (k === 'ArrowRight') { e.preventDefault(); openSub(sel, true); return; }
    if (k === 'Enter' || k === ' ') {
      e.preventDefault();
      if (enabled(items[sel]) && 'submenu' in (items[sel] as object)) openSub(sel, true);
      else run(items, sel);
    }
  };

  const row = (it: MenuItem, i: number, selected: boolean, onEnter: () => void, onClick: () => void, top: boolean) => (it === 'sep'
    ? <div key={i} className="ctx-sep" role="separator" />
    : (
      <div
        key={i}
        ref={top ? (el) => { rows.current[i] = el; } : undefined}
        role="menuitem"
        aria-disabled={it.disabled || undefined}
        aria-haspopup={'submenu' in it || undefined}
        className={`ctx-item${selected ? ' selected' : ''}${it.disabled ? ' disabled' : ''}`}
        onMouseEnter={onEnter}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClick}
      >
        <span>{it.label}</span>
        {'submenu' in it ? <span className="ctx-hint">›</span> : it.hint && <span className="ctx-hint">{it.hint}</span>}
      </div>
    ));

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
        onBlur={(e) => { if (!e.currentTarget.parentElement?.contains(e.relatedTarget as Node | null)) onClose(); }}
      >
        {items.map((it, i) => row(it, i, sel === i || sub?.at === i,
          () => {
            setSel(i);
            if (it !== 'sep' && 'submenu' in it) openSub(i, false);
            else if (sub) setSub(null);
          },
          () => { if (it !== 'sep' && 'submenu' in it) openSub(i, false); else run(items, i); },
          true))}
      </div>
      {sub && subItems && (
        <div ref={subRef} className="ctx-menu ctx-sub" role="menu" style={{ left: sub.x, top: sub.y }}>
          {subItems.map((it, i) => row(it, i, sub.sel === i,
            () => { if (enabled(it)) setSub({ ...sub, sel: i }); },
            () => run(subItems, i),
            false))}
        </div>
      )}
    </div>
  );
}
