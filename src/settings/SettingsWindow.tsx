// 1.0 Settings window (label "settings"; ⌘, or the gear in the activity bar).
// Toolbar tabs like a native Mac preferences window; every control writes settings.json,
// which every window applies live (see apply.ts / bridge.ts).
import { useEffect, useState, type ReactNode } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { api, errText, onMenu, type Integrations } from '../ipc';
import { setSettings, useSettings, type Settings } from '../settings';
import { checkForUpdateFromSettings } from '../updates';
import { startSettingsLook } from './apply';
import { SHORTCUTS } from './shortcuts';
import appIcon from '../../src-tauri/icons/128x128@2x.png';

const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const SETTINGS_PATH = '~/Library/Application Support/dev.glance.desktop/settings.json';

type TabId = 'general' | 'editor' | 'git' | 'appearance' | 'shortcuts' | 'updates';

const ico = (d: ReactNode) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const TABS: { id: TabId; label: string; icon: ReactNode }[] = [
  { id: 'general', label: 'General', icon: ico(<><circle cx="12" cy="12" r="3" /><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" /><circle cx="12" cy="12" r="6.6" /></>) },
  { id: 'editor', label: 'Editor', icon: ico(<path d="M8.5 7L3.5 12l5 5M15.5 7l5 5-5 5M13.5 5l-3 14" />) },
  { id: 'git', label: 'Git', icon: ico(<><circle cx="6.5" cy="5.5" r="2" /><circle cx="6.5" cy="18.5" r="2" /><circle cx="17.5" cy="7.5" r="2" /><path d="M6.5 7.5v9M17.5 9.5c0 4-5 4-9.6 7.6" /></>) },
  { id: 'appearance', label: 'Appearance', icon: ico(<><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5v17a8.5 8.5 0 0 0 0-17z" fill="currentColor" stroke="none" /></>) },
  { id: 'shortcuts', label: 'Shortcuts', icon: ico(<><rect x="2.5" y="6" width="19" height="12" rx="2.5" /><path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M7.5 14h9" /></>) },
  { id: 'updates', label: 'Updates', icon: ico(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5v8M8.5 12.5l3.5 3.5 3.5-3.5" /></>) },
];

export default function SettingsWindow() {
  const [tab, setTab] = useState<TabId>(() => {
    const t = new URLSearchParams(location.search).get('tab') as TabId | null;
    return t && TABS.some((x) => x.id === t) ? t : 'general';
  });

  useEffect(() => { startSettingsLook(); }, []);
  useEffect(() => { document.title = `${TABS.find((t) => t.id === tab)!.label}`; }, [tab]);

  // ⌘W (File › Close Tab in the native menu) closes this window.
  useEffect(() => {
    if (!inTauri) return;
    let un: (() => void) | null = null;
    let disposed = false;
    onMenu((id) => { if (id === 'close-tab') void getCurrentWindow().close().catch(() => {}); })
      .then((u) => { if (disposed) u(); else un = u; }).catch(() => {});
    return () => { disposed = true; un?.(); };
  }, []);

  const current = TABS.find((t) => t.id === tab)!;
  return (
    <div className="sw-root">
      <header className="sw-head" data-tauri-drag-region>
        <div className="sw-title" data-tauri-drag-region>{current.label}</div>
        <nav className="sw-tabs" aria-label="Settings sections" data-tauri-drag-region>
          {TABS.map((t) => (
            <button
              key={t.id}
              className={`sw-tab${t.id === tab ? ' on' : ''}`}
              aria-current={t.id === tab ? 'page' : undefined}
              onClick={() => setTab(t.id)}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </nav>
      </header>
      <main className="sw-main">
        {tab === 'general' && <General />}
        {tab === 'editor' && <Editor />}
        {tab === 'git' && <Git />}
        {tab === 'appearance' && <Appearance />}
        {tab === 'shortcuts' && <Shortcuts />}
        {tab === 'updates' && <Updates />}
      </main>
    </div>
  );
}

// ---- Building blocks ----

function useSetting<K extends keyof Settings>(k: K): [Settings[K], (v: Settings[K]) => void] {
  const v = useSettings((s) => s.s[k]);
  return [v, (nv) => { void setSettings({ [k]: nv } as Partial<Settings>).catch(() => {}); }];
}

const Sec = ({ children }: { children: ReactNode }) => <div className="sw-sec">{children}</div>;
const Grp = ({ children }: { children: ReactNode }) => <div className="sw-grp">{children}</div>;

function Row({ label, sub, children, tall }: { label: ReactNode; sub?: ReactNode; children?: ReactNode; tall?: boolean }) {
  return (
    <div className={`sw-row${tall ? ' tall' : ''}`}>
      <div className="sw-row-text">
        <div className="sw-lab">{label}</div>
        {sub && <div className="sw-sub">{sub}</div>}
      </div>
      {children != null && <div className="sw-row-ctl">{children}</div>}
    </div>
  );
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button className={`sw-switch${on ? ' on' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />;
}

function SwitchRow<K extends keyof Settings>({ k, label, sub }: { k: K; label: string; sub?: ReactNode }) {
  const [v, set] = useSetting(k);
  return <Row label={label} sub={sub} tall={!!sub}><Switch on={!!v} label={label} onChange={(nv) => set(nv as Settings[K])} /></Row>;
}

function Footer({ children }: { children?: ReactNode }) {
  return (
    <p className="sw-foot">
      {children ?? <>
        Settings are stored in <span className="sw-mono">{SETTINGS_PATH}</span> ·{' '}
        <a href="#" onClick={(e) => { e.preventDefault(); void api.settingsOpenFile().catch(() => {}); }}>Open settings.json</a>
      </>}
    </p>
  );
}

const Check = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" /></svg>
);

// ---- General ----

function Integration({ title, code, sub, installed, where, action, onInstall, isNew }: {
  title: string; code?: string; sub: ReactNode; installed: boolean | null; where: ReactNode; isNew?: boolean;
  action: string; onInstall: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async () => {
    setBusy(true); setErr(null);
    try { await onInstall(); } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Row
      tall
      label={<>{title}{code && <code className="sw-code">{code}</code>}{isNew && <span className="sw-new">New</span>}</>}
      sub={err ? <span className="sw-err">{err}</span> : sub}
    >
      {installed && <span className="sw-ok"><Check />{where}</span>}
      <button className="sw-btn" disabled={busy || installed === null} onClick={() => void run()}>
        {busy ? 'Installing…' : installed ? 'Reinstall' : action}
      </button>
    </Row>
  );
}

function General() {
  const [st, setSt] = useState<Integrations | null>(null);
  const refresh = () => (inTauri ? api.integrationsStatus().then(setSt).catch(() => {}) : Promise.resolve());
  useEffect(() => { void refresh(); }, []);
  return (
    <>
      <Sec>Integration</Sec>
      <Grp>
        <Integration
          title="Terminal command" code="glance"
          sub={<>Open any folder with <span className="sw-mono">glance .</span></>}
          installed={st ? st.cliInstalled : null}
          where={<>Installed in <span className="sw-mono">/usr/local/bin</span></>}
          action="Install…"
          isNew
          onInstall={async () => { await api.installCli(); await refresh(); }}
        />
        <Integration
          title="Finder “Open in Glance”"
          sub="Adds Open in Glance to the right-click menu for folders."
          installed={st ? st.finderInstalled : null}
          where="Added"
          action="Add"
          isNew
          onInstall={async () => { await api.installFinderAction(); await refresh(); }}
        />
      </Grp>
      <Footer />
    </>
  );
}

// ---- Editor ----

const SIZES = [10, 11, 12, 12.5, 13, 14, 15, 16, 18, 20];

function Editor() {
  const [size, setSize] = useSetting('fontSize');
  const sizes = SIZES.includes(size) ? SIZES : [...SIZES, size].sort((a, b) => a - b);
  return (
    <>
      <Sec>Font</Sec>
      <Grp>
        <Row label="Font size">
          <span className="sw-popwrap">
            <select className="sw-pop" value={size} onChange={(e) => setSize(Number(e.target.value))} aria-label="Font size">
              {sizes.map((n) => <option key={n} value={n}>{n} pt{n === 12.5 ? ' (default)' : ''}</option>)}
            </select>
            <span className="sw-chev" aria-hidden="true">
              <svg width="8" height="10" viewBox="0 0 8 10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><path d="M1.5 3.5 4 1l2.5 2.5M1.5 6.5 4 9l2.5-2.5" /></svg>
            </span>
          </span>
        </Row>
        <SwitchRow k="wordWrap" label="Word wrap" />
      </Grp>
      <Sec>Editing</Sec>
      <Grp>
        <SwitchRow k="lineHistory" label="Line history on current line" sub="Shows who last changed the line, and when, as quiet text after the code." />
        <SwitchRow k="autoSave" label="Auto Save" sub="Saves a second after you stop typing." />
      </Grp>
      <Footer />
    </>
  );
}

// ---- Git ----

function Git() {
  return (
    <>
      <Sec>Sync</Sec>
      <Grp>
        <SwitchRow k="fetchOnFocus" label="Fetch when the window comes into focus" sub="No timers. Keeps ahead/behind counts honest." />
      </Grp>
      <Footer />
    </>
  );
}

// ---- Appearance ----

function Appearance() {
  const [theme, setTheme] = useSetting('theme');
  const opts: { v: Settings['theme']; label: string }[] = [
    { v: 'system', label: 'System' }, { v: 'light', label: 'Light' }, { v: 'dark', label: 'Dark' },
  ];
  return (
    <>
      <Sec>Theme &amp; colour</Sec>
      <Grp>
        <div className="sw-row sw-theme-row">
          <div className="sw-row-text">
            <div className="sw-lab">Theme</div>
            <div className="sw-sub">System follows your Mac’s light or dark appearance.</div>
          </div>
          <div className="sw-themes" role="radiogroup" aria-label="Theme">
            {opts.map((o) => (
              <button key={o.v} role="radio" aria-checked={theme === o.v} className={`sw-thm${theme === o.v ? ' on' : ''}`} onClick={() => setTheme(o.v)}>
                <span className={`sw-thumb ${o.v}`} aria-hidden="true"><span /><i /></span>
                {o.label}
              </button>
            ))}
          </div>
        </div>
      </Grp>
      <Footer>Code font size is in Editor.</Footer>
    </>
  );
}

// ---- Shortcuts ----

function Keys({ k }: { k: string }) {
  return <span className="sw-keys">{k.split(' ').map((part, i) => <kbd key={i}>{part}</kbd>)}</span>;
}

function Shortcuts() {
  return (
    <>
      <div className="sw-grp sw-table">
        <div className="sw-thead"><span>Command</span><span>Shortcut</span></div>
        <div className="sw-tbody">
          {SHORTCUTS.map((g) => (
            <div key={g.group}>
              <div className="sw-tgroup">{g.group}</div>
              {g.items.map(([label, keys]) => (
                <div className="sw-trow" key={label}><span>{label}</span><Keys k={keys} /></div>
              ))}
            </div>
          ))}
        </div>
      </div>
      <Footer>Shortcuts can’t be changed yet.</Footer>
    </>
  );
}

// ---- Updates ----

type CheckState =
  | { kind: 'idle' } | { kind: 'checking' } | { kind: 'uptodate'; at: Date }
  | { kind: 'found'; version: string } | { kind: 'error'; msg: string };

function Updates() {
  const [c, setC] = useState<CheckState>({ kind: 'idle' });
  const run = async () => {
    setC({ kind: 'checking' });
    try {
      const v = await checkForUpdateFromSettings();
      setC(v ? { kind: 'found', version: v } : { kind: 'uptodate', at: new Date() });
    } catch (e) {
      setC({ kind: 'error', msg: errText(e) });
    }
  };
  const status =
    c.kind === 'checking' ? 'Checking for updates…'
      : c.kind === 'uptodate' ? `You’re up to date · checked today at ${c.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
        : c.kind === 'found' ? `Glance ${c.version} is available. Install it from the banner in the main window.`
          : c.kind === 'error' ? `Couldn’t check for updates: ${c.msg}`
            : null;
  return (
    <>
      <div className="sw-grp sw-hero">
        <img src={appIcon} alt="" width={44} height={44} />
        <div className="sw-hero-text">
          <div className="sw-hero-name">Glance {__APP_VERSION__}</div>
          {status && <div className={`sw-sub${c.kind === 'error' ? ' sw-err' : ''}`}>{status}</div>}
        </div>
        <button className="sw-btn" disabled={c.kind === 'checking'} onClick={() => void run()}>Check Now</button>
      </div>
      <Sec>Automatic updates</Sec>
      <Grp>
        <SwitchRow k="autoCheckUpdates" label="Check for updates automatically" sub="Once a day. Nothing is downloaded until you press Install." />
      </Grp>
      <Footer />
    </>
  );
}
