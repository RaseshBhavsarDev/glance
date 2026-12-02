import { useCallback, useLayoutEffect, useState } from 'react';

export const ROW_HEIGHT = 22;

/**
 * Tiny fixed-row-height windowing hook. Attach `ref` to the scroll container, render a spacer of
 * `totalHeight` and only rows [start, end) absolutely positioned at `i * rowHeight`.
 */
export function useWindow(count: number, rowHeight = ROW_HEIGHT, overscan = 12) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [view, setView] = useState({ top: 0, height: 0 });

  useLayoutEffect(() => {
    if (!el) return;
    const measure = () => {
      const top = el.scrollTop, height = el.clientHeight;
      setView((v) => (v.top === top && v.height === height ? v : { top, height }));
    };
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener('scroll', measure);
      ro?.disconnect();
    };
  }, [el]);

  const height = view.height || 1000; // before first measure, render a screenful
  const start = Math.max(0, Math.floor(view.top / rowHeight) - overscan);
  const end = Math.min(count, Math.ceil((view.top + height) / rowHeight) + overscan);
  const ref = useCallback((n: HTMLDivElement | null) => setEl(n), []);
  return { ref, start, end, totalHeight: count * rowHeight };
}
