// M12: "changed 12s ago" / live-dot helpers. Times come from watcher events (store.changedAt),
// so they only cover changes seen since the repo was opened in this window.
import { useEffect, useState } from 'react';

export const LIVE_MS = 60_000;

/** Re-render every `ms` while mounted and `active`. Off when idle, so no timer runs without need. */
export function useNow(active: boolean, ms = 10_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [active, ms]);
  return now;
}

export function isLive(at: number | undefined, now: number): boolean {
  return at != null && now - at < LIVE_MS;
}

/** Short relative time: "just now", "12s ago", "4m ago", "2h ago". */
export function agoShort(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/** True if any time in `map` is recent enough that labels still need ticking (last hour). */
export function anyRecent(map: Record<string, number>, now: number): boolean {
  for (const k in map) if (now - map[k] < 3_600_000) return true;
  return false;
}
