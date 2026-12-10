/** Shared by the e2e specs: connect to the mock API and check the cover-screen layout rules. */
import { expect, type Page } from '@playwright/test';

export const API = 'http://localhost:8788/exec';
export const SHOTS = 'test-results/screens';

export async function connect(page: Page, token = 'dev-token') {
  await page.addInitScript(
    ([apiUrl, t]) => {
      if (!localStorage.getItem('wl.config')) localStorage.setItem('wl.config', JSON.stringify({ apiUrl, token: t, showViewport: false }));
    },
    [API, token],
  );
}

export interface LayoutReport {
  pageScrolls: boolean;
  inCutout: string[];
  tooSmall: string[];
  shortTiles: string[];
  compact: boolean;
}

/** Visible part of each control (clipped by scroll containers) checked against the cover-screen rules. */
export async function layout(page: Page): Promise<LayoutReport> {
  return page.evaluate(() => {
    const W = innerWidth;
    const H = innerHeight;
    const zone = { right: W * 0.3, top: H * 0.75 };
    const name = (el: Element) => (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 30);

    function visibleRect(el: Element) {
      let r = el.getBoundingClientRect();
      let box = { l: r.left, t: r.top, r: r.right, b: r.bottom };
      for (let p = el.parentElement; p; p = p.parentElement) {
        const cs = getComputedStyle(p);
        if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
          r = p.getBoundingClientRect();
          box = { l: Math.max(box.l, r.left), t: Math.max(box.t, r.top), r: Math.min(box.r, r.right), b: Math.min(box.b, r.bottom) };
        }
      }
      box = { l: Math.max(box.l, 0), t: Math.max(box.t, 0), r: Math.min(box.r, W), b: Math.min(box.b, H) };
      return box.r - box.l > 0.5 && box.b - box.t > 0.5 ? box : null;
    }

    const controls = [...document.querySelectorAll('button, a[href], input, select, textarea')];
    const inCutout: string[] = [];
    const tooSmall: string[] = [];
    for (const el of controls) {
      const v = visibleRect(el);
      if (!v) continue;
      if (v.l < zone.right - 0.5 && v.b > zone.top + 0.5) inCutout.push(name(el));
      const full = el.getBoundingClientRect();
      if (el.matches('button') && (full.width < 47.5 || full.height < 47.5)) tooSmall.push(`${name(el)} ${full.width}x${full.height}`);
    }
    const shortTiles = [...document.querySelectorAll('.tile')]
      .map((t) => t.getBoundingClientRect())
      .filter((r) => r.height < 63.5)
      .map((r) => String(r.height));
    const se = document.scrollingElement!;
    return {
      pageScrolls: se.scrollHeight > se.clientHeight + 1 || se.scrollWidth > se.clientWidth + 1,
      inCutout,
      tooSmall,
      shortTiles,
      compact: document.documentElement.classList.contains('compact'),
    };
  });
}

export async function expectCoverRules(page: Page, label: string) {
  const r = await layout(page);
  expect(r.compact, `${label}: compact mode`).toBe(true);
  expect(r.pageScrolls, `${label}: page must not scroll`).toBe(false);
  expect(r.inCutout, `${label}: controls in the camera cutout zone`).toEqual([]);
  expect(r.tooSmall, `${label}: touch targets under 48 px`).toEqual([]);
  expect(r.shortTiles, `${label}: grid buttons under 64 px`).toEqual([]);
}

