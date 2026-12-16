import { useStore } from '../store';
import { IconClose } from '../icons';

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  if (!toasts.length) return null;
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`} role="status">
          <span className="toast-icon" aria-hidden="true">{t.kind === 'error' ? '!' : t.kind === 'success' ? '✓' : 'i'}</span>
          <div className="toast-msg">{t.message}</div>
          {t.action && (
            <button className="toast-action" onClick={() => { dismiss(t.id); t.action!.run(); }}>{t.action.label}</button>
          )}
          <button className="icon-btn" title="Close" onClick={() => dismiss(t.id)}><IconClose /></button>
        </div>
      ))}
    </div>
  );
}
