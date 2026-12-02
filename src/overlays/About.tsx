// Glance › About Glance: our own sheet (same content as Pipelines' About).
import { useEffect, useRef } from 'react';
import { api } from '../ipc';
import appIcon from '../../src-tauri/icons/128x128@2x.png';

export function About({ onClose }: { onClose: () => void }) {
  const ok = useRef<HTMLButtonElement>(null);
  useEffect(() => { ok.current?.focus(); }, []);
  return (
    <div className="overlay-backdrop dim" onClick={onClose} onKeyDown={(e) => { if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); onClose(); } }}>
      <div className="about" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="About Glance">
        <img src={appIcon} alt="" width={96} height={96} />
        <div className="about-name">Glance</div>
        <div className="about-version">Version {__APP_VERSION__}</div>
        <div className="about-credit">Created by Rasesh Bhavsar</div>
        <button className="link about-link" onClick={() => void api.openUrl('https://github.com/RaseshBhavsarDev').catch(() => {})}>
          github.com/RaseshBhavsarDev
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 17L17 7" /><path d="M8 7h9v9" /></svg>
        </button>
        <div className="about-copy">© 2026 Rasesh Bhavsar</div>
        <button ref={ok} className="btn secondary about-ok" onClick={onClose}>OK</button>
      </div>
    </div>
  );
}
