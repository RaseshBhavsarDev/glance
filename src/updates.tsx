// M9: optional in-app updates (same design as Pipelines). Nothing is downloaded or installed
// until the user presses Install. The only network call is a daily GET of latest.json from
// GitHub Releases, and it can be switched off in the update sheet.
import { useCallback, useEffect, useRef, useState } from 'react';
import appIcon from '../src-tauri/icons/128x128@2x.png';
import { setSettings, useSettings } from './settings';

export interface UpdateInfo {
  version: string;
  currentVersion: string;
  notes: string;
  date?: string; // release date from latest.json (RFC 3339), if any
  install: (onProgress: (done: number, total: number | null) => void) => Promise<void>;
}

const DAY = 86_400_000;
const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const K = {
  last: 'glance.update.lastCheck',
  snooze: 'glance.update.snoozedUntil',
  skip: 'glance.update.skippedVersion',
  found: 'glance.update.found', // tells other windows that a check found something
};
const LS = {
  get<T>(k: string, d: T): T {
    try {
      const v = localStorage.getItem(k);
      return v == null ? d : (JSON.parse(v) as T);
    } catch {
      return d;
    }
  },
  set(k: string, v: unknown) {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ }
  },
};

async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (!inTauri) {
    // Browser preview: pretend an update exists only when asked to (?update), for screenshots.
    if (!new URLSearchParams(location.search).has('update')) return null;
    // Use the newest real release notes so long notes can be checked in a browser (Safari = WebKit).
    const files = import.meta.glob('../release-notes/*.md', { query: '?raw', import: 'default' });
    const newest = Object.keys(files).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
    return {
      version: newest?.match(/([\d.]+)\.md$/)?.[1] ?? '0.3.0',
      currentVersion: __APP_VERSION__,
      notes: newest ? ((await files[newest]()) as string) : '- New: Hunk staging. Stage single hunks right from the diff view',
      date: new Date().toISOString(),
      install: async () => {},
    };
  }
  const { check } = await import('@tauri-apps/plugin-updater');
  const u = await check();
  if (!u) return null;
  return {
    version: u.version,
    currentVersion: u.currentVersion,
    notes: u.body ?? '',
    date: u.date,
    install: async (onProgress) => {
      let total: number | null = null;
      let done = 0;
      await u.downloadAndInstall((e) => {
        if (e.event === 'Started') total = e.data.contentLength ?? null;
        if (e.event === 'Progress') {
          done += e.data.chunkLength;
          onProgress(done, total);
        }
      });
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    },
  };
}

/**
 * 1.0 Settings › Updates › Check Now (Settings window). Returns the newer version or null.
 * A find is announced to the main windows (storage event), which show their update banner.
 */
export async function checkForUpdateFromSettings(): Promise<string | null> {
  const u = await checkForUpdate();
  LS.set(K.last, Date.now());
  if (u) {
    try { localStorage.removeItem(K.snooze); localStorage.removeItem(K.skip); } catch { /* ignore */ }
    LS.set(K.found, `${u.version}@${Date.now()}`);
  }
  return u ? u.version : null;
}

export function useUpdater() {
  // 1.0: lives in settings.json (Settings › Updates); shared by all windows.
  const autoCheck = useSettings((s) => s.s.autoCheckUpdates);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [snoozedUntil, setSnoozedUntil] = useState<number>(() => LS.get(K.snooze, 0));
  const [sheet, setSheet] = useState<'update' | 'uptodate' | 'error' | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const busy = useRef(false);

  const setAutoCheck = (v: boolean) => { void setSettings({ autoCheckUpdates: v }).catch(() => {}); };

  /** manual = from the menu: always report back, ignore "skip this version". */
  const runCheck = useCallback(async (manual: boolean) => {
    if (busy.current) return;
    busy.current = true;
    setChecking(true);
    try {
      const u = await checkForUpdate();
      LS.set(K.last, Date.now());
      const relevant = u && (manual || u.version !== LS.get<string | null>(K.skip, null)) ? u : null;
      setUpdate(relevant);
      if (relevant && !manual) LS.set(K.found, relevant.version);
      if (manual) setSheet(relevant ? 'update' : 'uptodate');
    } catch (e) {
      if (manual) {
        setCheckError(String(e));
        setSheet('error');
      }
    } finally {
      busy.current = false;
      setChecking(false);
    }
  }, []);

  // Automatic check: shortly after launch, then at most once a day (shared by all windows).
  useEffect(() => {
    if (!autoCheck) return;
    const tick = () => {
      if (Date.now() - LS.get(K.last, 0) > DAY) {
        LS.set(K.last, Date.now()); // claim it so other windows don't check too
        void runCheck(false);
      }
    };
    const first = setTimeout(tick, 10_000);
    const id = setInterval(tick, 60 * 60_000);
    return () => { clearTimeout(first); clearInterval(id); };
  }, [autoCheck, runCheck]);

  // Keep windows in sync: Later / Skip / the auto-check switch, and updates another window found.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === K.snooze) setSnoozedUntil(LS.get(K.snooze, 0));
      if (e.key === K.skip) setUpdate((u) => (u && u.version === LS.get<string | null>(K.skip, null) ? null : u));
      if (e.key === K.found && e.newValue) void runCheck(false);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [runCheck]);

  // Browser preview: ?update shows the banner, ?update&sheet opens the sheet.
  useEffect(() => {
    if (inTauri) return;
    const q = new URLSearchParams(location.search);
    if (q.has('update')) void runCheck(q.has('sheet'));
  }, [runCheck]);

  const checkNow = useCallback(() => runCheck(true), [runCheck]);

  const later = () => {
    const until = Date.now() + DAY;
    LS.set(K.snooze, until);
    setSnoozedUntil(until);
    setSheet(null);
  };

  const skip = () => {
    if (update) LS.set(K.skip, update.version);
    setUpdate(null);
    setSheet(null);
  };

  return {
    update,
    showBanner: !!update && Date.now() > snoozedUntil && sheet === null,
    sheet,
    setSheet,
    checkError,
    checking,
    autoCheck,
    setAutoCheck,
    checkNow,
    later,
    skip,
  };
}

export type Updater = ReturnType<typeof useUpdater>;

export function UpdateBanner({ u }: { u: Updater }) {
  if (!u.showBanner || !u.update) return null;
  return (
    <div className="update-banner" role="status">
      <span className="update-ic" aria-hidden="true">↑</span>
      <span className="update-text">
        <b>Glance {u.update.version} is available</b>
        <span className="update-sub"> · you have {u.update.currentVersion}</span>
      </span>
      <span className="update-spacer" />
      <button className="btn secondary" onClick={() => u.setSheet('update')}>What's new</button>
      <button className="btn secondary" onClick={u.later}>Later</button>
      <button className="btn primary" onClick={() => u.setSheet('update')}>Install &amp; restart</button>
    </div>
  );
}

// Release notes are a plain bullet list (release-notes/<version>.md). The first bullet is the
// headline: "New: Inline blame. See who…" → title "Inline blame" + sentence. Other bullets list
// below it (first 3, then "Show N more"); lines that aren't bullets become a closing paragraph.
export function parseNotes(text: string) {
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const isItem = (l: string) => /^[-*•]\s/.test(l);
  const items = lines.filter(isItem).map((l) => l.replace(/^[-*•]\s*/, ''));
  const paras = lines.filter((l) => !isItem(l));
  let hero: { title: string; text: string } | null = null;
  const first = items.shift();
  if (first) {
    const t = first.replace(/^New:\s*/i, '');
    const m = t.match(/^(.{2,48}?)[:.]\s+(.*)$/);
    hero = m ? { title: m[1].trim(), text: m[2].charAt(0).toUpperCase() + m[2].slice(1) } : { title: t, text: '' };
  }
  return { hero, items, paras };
}

/** **bold** and `code` only; everything else is plain text (React escapes it). */
function Inline({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith('**') && p.endsWith('**') && p.length > 4 ? <b key={i}>{p.slice(2, -2)}</b>
        : p.startsWith('`') && p.endsWith('`') && p.length > 2 ? <code key={i}>{p.slice(1, -1)}</code>
        : p,
      )}
    </>
  );
}

const SHOW = 3;

function Notes({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const { hero, items, paras } = parseNotes(text);
  if (!hero && !paras.length) return null;
  const shown = open ? items : items.slice(0, SHOW);
  return (
    <div className="update-body">
      {hero && (
        <div className="update-hero">
          <span className="update-hero-ic" aria-hidden="true">✦</span>
          <div className="update-hero-title"><Inline text={hero.title} /><span className="update-pill">New</span></div>
          {hero.text && <div className="update-hero-text"><Inline text={hero.text} /></div>}
        </div>
      )}
      {items.length > 0 && (
        <>
          <div className="update-label">Also in this update</div>
          <ul className="update-items">
            {shown.map((l, i) => <li key={i}><Inline text={l} /></li>)}
          </ul>
          {items.length > SHOW && (
            <button className="update-more" onClick={() => setOpen(!open)}>
              {open ? 'Show less' : `Show ${items.length - SHOW} more`}
            </button>
          )}
        </>
      )}
      {paras.map((p, i) => <p key={i} className="update-para"><Inline text={p} /></p>)}
    </div>
  );
}

function released(date?: string) {
  if (!date) return '';
  const d = new Date(date);
  if (isNaN(d.getTime())) return '';
  return ` · released ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
}

const mb = (n: number) => `${(n / 1_048_576).toFixed(1)} MB`;

export function UpdateSheet({ u }: { u: Updater }) {
  const [progress, setProgress] = useState<{ done: number; total: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!u.sheet) return null;
  const close = () => { if (!progress) u.setSheet(null); };

  const install = async () => {
    if (!u.update) return;
    setError(null);
    setProgress({ done: 0, total: null });
    try {
      await u.update.install((done, total) => setProgress({ done, total }));
    } catch (e) {
      setError(String(e));
      setProgress(null);
    }
  };

  const autoSwitch = (
    <label className="update-auto">
      <input type="checkbox" checked={u.autoCheck} onChange={(e) => u.setAutoCheck(e.target.checked)} />
      <span>Check for updates automatically, once a day</span>
    </label>
  );

  return (
    <div className="overlay-backdrop dim" onClick={close} onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
      <div className="update-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Software update">
        <div className="update-head">
          <img src={appIcon} alt="" width={56} height={56} />
          <div>
            {u.sheet === 'update' && u.update ? (
              <>
                <b>Glance {u.update.version} is available</b>
                <div className="update-sub">You have {u.update.currentVersion}{released(u.update.date)}</div>
              </>
            ) : u.sheet === 'uptodate' ? (
              <>
                <b>You're up to date</b>
                <div className="update-sub">Glance {__APP_VERSION__} is the latest version.</div>
              </>
            ) : (
              <>
                <b>Couldn't check for updates</b>
                <div className="update-sub update-err">{u.checkError}</div>
              </>
            )}
          </div>
        </div>

        {u.sheet === 'update' && u.update && (
          <>
            <Notes text={u.update.notes} />
            {error && <div className="update-err update-pad">Update failed: {error}</div>}
            <div className="update-foot">
              {progress ? (
                <div className="update-progress">
                  <div className="update-row">
                    <span>{progress.total && progress.done >= progress.total ? 'Installing…' : 'Downloading…'}</span>
                    <span className="update-spacer" />
                    <span>{mb(progress.done)}{progress.total ? ` of ${mb(progress.total)}` : ''}</span>
                  </div>
                  <span className="update-meter">
                    <span style={{ width: progress.total ? `${Math.min(100, (progress.done / progress.total) * 100)}%` : '30%' }} />
                  </span>
                </div>
              ) : autoSwitch}
              <div className="update-row">
                {!progress && <button className="btn update-skip" onClick={u.skip}>Skip this version</button>}
                <span className="update-spacer" />
                {!progress && <button className="btn secondary" onClick={u.later}>Later</button>}
                <button className="btn primary" onClick={install} disabled={!!progress} autoFocus>Install &amp; restart</button>
              </div>
            </div>
          </>
        )}
        {u.sheet !== 'update' && (
          <div className="update-foot">
            <div className="update-row">
              {autoSwitch}
              <span className="update-spacer" />
              {u.sheet === 'error' && <button className="btn secondary" onClick={u.checkNow}>Try again</button>}
              <button className="btn primary" onClick={() => u.setSheet(null)} autoFocus>OK</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
