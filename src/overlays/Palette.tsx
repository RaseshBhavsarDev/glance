import { useEffect, useRef, useState, type ReactNode } from 'react';

export interface PaletteItem { key: string; render: ReactNode; }

/** Command-palette shell shared by QuickOpen and BranchPicker. */
export function Palette(props: {
  placeholder: string;
  query: string;
  onQuery: (q: string) => void;
  items: PaletteItem[];
  onPick: (index: number) => void;
  onClose: () => void;
  empty?: string;
  footer?: ReactNode;
  /** Free-text prompt (M15 stash message): Enter calls this instead of picking an item. */
  onEnter?: () => void;
}) {
  const { items, onPick, onClose } = props;
  const [sel, setSel] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { setSel(0); }, [props.query, items.length]);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    const el = list.current?.children[sel] as HTMLElement | undefined;
    el?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (props.onEnter) props.onEnter(); else if (items[sel]) onPick(sel); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };

  return (
    <div className="overlay-backdrop" onMouseDown={onClose}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={input}
          className="palette-input"
          placeholder={props.placeholder}
          value={props.query}
          spellCheck={false}
          onChange={(e) => props.onQuery(e.target.value)}
          onKeyDown={onKey}
          onBlur={() => setTimeout(() => { if (!document.activeElement?.closest('.palette')) onClose(); }, 0)}
        />
        <div className="palette-list" ref={list}>
          {items.map((it, i) => (
            <div
              key={it.key}
              className={`palette-item${i === sel ? ' selected' : ''}`}
              onMouseMove={() => { if (sel !== i) setSel(i); }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPick(i)}
            >
              {it.render}
            </div>
          ))}
          {!items.length && props.empty && <div className="palette-empty">{props.empty}</div>}
        </div>
        {props.footer && <div className="palette-footer">{props.footer}</div>}
      </div>
    </div>
  );
}
