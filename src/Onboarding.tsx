// 1.0 first run: a small one-time sheet over the Welcome screen (lazy-loaded from Welcome.tsx).
// Step 1 says what Glance is; step 2 offers a few settings. Closing it (Continue, Skip or Esc)
// sets `onboarded` so it never shows again; the Welcome screen behind it is step 3, "Open a folder".
// Glance never asks for, or sets, a Git name or email here.
import { useEffect, useState } from 'react';
import { api, errText } from './ipc';
import { setSettings, useSettings, type Settings } from './settings';

const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

const i16 = { className: 'ob-i', viewBox: '0 0 16 16', 'aria-hidden': true } as const;

export default function Onboarding({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState<1 | 2>(1);
  const finish = () => { onDone(); void setSettings({ onboarded: true }).catch(() => {}); };

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); finish(); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="ob-backdrop">
      <div className={`ob-sheet${step === 2 ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby="ob-title">
        <ol className="ob-steps" aria-label="Setup steps">
          <li className={step === 1 ? 'on' : 'done'} aria-current={step === 1 ? 'step' : undefined}><span aria-hidden="true" />Welcome</li>
          <li className={step === 2 ? 'on' : ''} aria-current={step === 2 ? 'step' : undefined}><span aria-hidden="true" />Set up</li>
          <li><span aria-hidden="true" />Open a folder</li>
        </ol>
        {step === 1 ? <Hello onNext={() => setStep(2)} /> : <SetUp onSkip={finish} onDone={finish} />}
      </div>
    </div>
  );
}

function Hello({ onNext }: { onNext: () => void }) {
  return (
    <div className="ob-body ob-hello">
      <svg width="56" height="56" viewBox="0 0 64 64" aria-hidden="true">
        <rect x="2" y="2" width="60" height="60" rx="14" fill="#17181C" />
        <rect x="2.5" y="2.5" width="59" height="59" rx="13.5" fill="none" stroke="#FFFFFF" strokeOpacity=".08" />
        <rect x="11" y="13" width="42" height="34" rx="4" fill="#202227" stroke="#33363D" />
        <circle cx="16" cy="18" r="1.3" fill="#FF5F57" /><circle cx="20" cy="18" r="1.3" fill="#FEBC2E" /><circle cx="24" cy="18" r="1.3" fill="#28C840" />
        <g strokeLinecap="round" strokeWidth="2.5" fill="none">
          <path d="M15 25.5h3M22 25.5h12" stroke="#F0545C" />
          <path d="M15 32h3M16.5 30.5v3M22 32h18" stroke="#3CC46B" />
          <path d="M15 38.5h3M16.5 37v3M22 38.5h11" stroke="#3CC46B" />
        </g>
        <circle cx="48" cy="47" r="10" fill="#2F7BF5" stroke="#17181C" strokeWidth="2.5" />
        <path d="m43.5 47 3 3 6-6" fill="none" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <h1 id="ob-title">Glance</h1>
      <p className="ob-lead">The 6 MB code editor for Mac, with Git built in.</p>
      <ul className="ob-points">
        <li><svg {...i16}><path d="M9 1.5 3.5 9H8l-1 5.5L12.5 7H8l1-5.5Z" /></svg>Opens in a blink</li>
        <li><svg {...i16}><circle cx="5" cy="3.5" r="1.5" /><circle cx="5" cy="12.5" r="1.5" /><circle cx="11" cy="5" r="1.5" /><path d="M5 5v6M11 6.5c0 2.5-6 2-6 4.5" /></svg>Git built in</li>
        <li><svg {...i16}><rect x="3" y="7" width="10" height="7" rx="1.5" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" /></svg>Private: no account, no tracking</li>
      </ul>
      <button className="ob-btn pri" onClick={onNext} autoFocus>Get Started</button>
    </div>
  );
}

/** "Git found" line: checking… → version (green check), or a calm warning with the install hint. */
function GitFound() {
  const [git, setGit] = useState<{ ok: boolean; text: string } | null>(null);
  const check = () => {
    setGit(null);
    if (!inTauri) { setGit({ ok: false, text: 'Git could not be checked here.' }); return; }
    api.gitVersion().then((v) => setGit({ ok: true, text: v.trim() })).catch((e) => setGit({ ok: false, text: errText(e) }));
  };
  useEffect(check, []);
  return (
    <div className="ob-grp">
      <div className="ob-row ob-git" aria-live="polite">
        <span className={`ob-git-ico ${git ? (git.ok ? 'ok' : 'warn') : 'wait'}`} aria-hidden="true">
          {git?.ok ? <svg {...i16}><path d="m3.5 8.5 3 3 6-7" /></svg> : git ? <svg {...i16}><path d="M8 4.5v4M8 11.2v.1" /></svg> : null}
        </span>
        <div className="ob-text">
          {!git ? <div className="ob-lab ob-dim">Checking for Git…</div>
            : git.ok ? <div className="ob-lab">Git found <span className="ob-git-v">· {git.text}</span></div>
              : <>
                <div className="ob-lab">Git not found</div>
                <div className="ob-hint">{git.text} <button className="ob-link" onClick={check}>Check again</button></div>
              </>}
          {git?.ok && <div className="ob-hint">Glance uses each repository's own Git settings and accounts. It never changes your global config.</div>}
        </div>
      </div>
    </div>
  );
}

const THEMES: { v: Settings['theme']; label: string }[] = [
  { v: 'system', label: 'System' }, { v: 'light', label: 'Light' }, { v: 'dark', label: 'Dark' },
];

function SetUp({ onSkip, onDone }: { onSkip: () => void; onDone: () => void }) {
  const theme = useSettings((s) => s.s.theme);
  const autoCheck = useSettings((s) => s.s.autoCheckUpdates);
  const [cli, setCli] = useState<'unknown' | 'no' | 'busy' | 'yes'>('unknown');
  const [cliErr, setCliErr] = useState<string | null>(null);

  useEffect(() => {
    if (!inTauri) { setCli('no'); return; }
    api.integrationsStatus().then((s) => setCli(s.cliInstalled ? 'yes' : 'no')).catch(() => setCli('no'));
  }, []);

  const install = async () => {
    setCli('busy'); setCliErr(null);
    try { await api.installCli(); setCli('yes'); } catch (e) { setCliErr(errText(e)); setCli('no'); }
  };

  return (
    <>
      <div className="ob-body ob-setup">
        <h1 id="ob-title">A few quick choices</h1>
        <p className="ob-lead">You can change any of these later in Settings.</p>
        <div className="ob-groups">
          <GitFound />
          <div className="ob-grp">
            <div className="ob-row" role="radiogroup" aria-labelledby="ob-ap">
              <span id="ob-ap" className="ob-lab">Appearance</span>
              <div className="ob-themes">
                {THEMES.map((t) => (
                  <button key={t.v} role="radio" aria-checked={theme === t.v} className={`ob-thm${theme === t.v ? ' on' : ''}`}
                    onClick={() => void setSettings({ theme: t.v }).catch(() => {})}>
                    <span className={`ob-tb ${t.v}`} aria-hidden="true"><span /></span>
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="ob-grp">
            <div className="ob-row">
              <div className="ob-text">
                <div className="ob-lab">Add the <span className="ob-mono">glance</span> command to Terminal</div>
                <div className="ob-hint">{cliErr ? <span className="ob-err">{cliErr}</span> : <>Open any folder with <span className="ob-mono">glance .</span></>}</div>
              </div>
              {cli === 'yes'
                ? <span className="ob-ok"><svg {...i16}><path d="m3.5 8.5 3 3 6-7" /></svg>Installed</span>
                : <button className="ob-btn sm" disabled={cli !== 'no'} onClick={() => void install()}>{cli === 'busy' ? 'Installing…' : 'Install…'}</button>}
            </div>
            <div className="ob-row">
              <div className="ob-text">
                <div className="ob-lab">Check for updates once a day</div>
                <div className="ob-hint">The only network call Glance makes on its own.</div>
              </div>
              <button className={`sw-switch${autoCheck ? ' on' : ''}`} role="switch" aria-checked={autoCheck} aria-label="Check for updates once a day"
                onClick={() => void setSettings({ autoCheckUpdates: !autoCheck }).catch(() => {})} />
            </div>
          </div>
        </div>
      </div>
      <div className="ob-foot">
        <span className="ob-count">Step 2 of 3</span>
        <button className="ob-btn" onClick={onSkip}>Skip</button>
        <button className="ob-btn pri" onClick={onDone} autoFocus>Continue</button>
      </div>
    </>
  );
}
