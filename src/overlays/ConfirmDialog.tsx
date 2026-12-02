import { useEffect, useRef } from 'react';
import { useStore } from '../store';

export function ConfirmDialog() {
  const dialog = useStore((s) => s.dialog);
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => { primary.current?.focus(); }, [dialog]);
  if (!dialog) return null;
  const danger = dialog.buttons.some((b) => b.danger);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); dialog.resolve(null); }
  };
  return (
    <div className="overlay-backdrop dim" onKeyDown={onKey}>
      <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dialog-title">
        <div className={`dialog-icon${danger ? ' danger' : ''}`} aria-hidden="true">
          {danger
            ? <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 14L4 9l5-5" /><path d="M4 9h11a5 5 0 010 10h-3" /></svg>
            : '!'}
        </div>
        <div className="dialog-body">
          <div className="dialog-title" id="dialog-title">{dialog.title}</div>
          {dialog.detail && <div className="dialog-detail">{dialog.detail}</div>}
          <div className="dialog-buttons">
            {dialog.buttons.map((b) => (
              <button
                key={b.id}
                ref={(danger ? b.id === 'cancel' : b.primary) ? primary : undefined}
                className={`btn${b.danger ? ' danger' : b.primary ? ' primary' : ' secondary'}`}
                onClick={() => dialog.resolve(b.id === 'cancel' ? null : b.id)}
              >
                {b.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
