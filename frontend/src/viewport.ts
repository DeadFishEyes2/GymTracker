import { useEffect, useState } from 'preact/hooks';

/**
 * Compact mode is for the Flip 6 cover screen (and MultiStar pop-up windows):
 * on whenever the viewport is under COMPACT_MAX_HEIGHT CSS px tall.
 * Tune this after reading the real numbers from Settings → Show viewport.
 */
export const COMPACT_MAX_HEIGHT = 480;

export interface Viewport {
  w: number;
  h: number;
  dpr: number;
  compact: boolean;
}

export function readViewport(): Viewport {
  const w = window.innerWidth;
  const h = window.innerHeight;
  return { w, h, dpr: window.devicePixelRatio || 1, compact: h < COMPACT_MAX_HEIGHT };
}

/** Sets html.compact before first paint and keeps it in sync. */
export function applyCompactClass(v: Viewport = readViewport()) {
  document.documentElement.classList.toggle('compact', v.compact);
}

export function useViewport(): Viewport {
  const [v, setV] = useState(readViewport);
  useEffect(() => {
    const on = () => {
      const next = readViewport();
      applyCompactClass(next);
      setV(next);
    };
    addEventListener('resize', on);
    window.visualViewport?.addEventListener('resize', on);
    return () => {
      removeEventListener('resize', on);
      window.visualViewport?.removeEventListener('resize', on);
    };
  }, []);
  return v;
}
