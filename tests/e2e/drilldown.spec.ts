/**
 * Milestone 3: drill-down UI, compact-first for the Flip 6 cover screen.
 * Runs the built app (vite preview) against the mock API (real backend code, in-memory Sheet).
 */
import { expect, test, type Page } from '@playwright/test';

const API = 'http://localhost:8788/exec';
const SHOTS = 'test-results/screens';

async function connect(page: Page, token = 'dev-token') {
  await page.addInitScript(
    ([apiUrl, t]) => {
      if (!localStorage.getItem('wl.config')) localStorage.setItem('wl.config', JSON.stringify({ apiUrl, token: t, showViewport: false }));
    },
    [API, token],
  );
}

interface LayoutReport {
  pageScrolls: boolean;
  inCutout: string[];
  tooSmall: string[];
  shortTiles: string[];
  compact: boolean;
}

/** Visible part of each control (clipped by scroll containers) checked against the cover-screen rules. */
async function layout(page: Page): Promise<LayoutReport> {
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

async function expectCoverRules(page: Page, label: string) {
  const r = await layout(page);
  expect(r.compact, `${label}: compact mode`).toBe(true);
  expect(r.pageScrolls, `${label}: page must not scroll`).toBe(false);
  expect(r.inCutout, `${label}: controls in the camera cutout zone`).toEqual([]);
  expect(r.tooSmall, `${label}: touch targets under 48 px`).toEqual([]);
  expect(r.shortTiles, `${label}: grid buttons under 64 px`).toEqual([]);
}

const tap = (page: Page, label: string) => page.locator('.tile', { hasText: new RegExp(`^${label}›?$`) }).click();

for (const [w, h] of [
  [340, 340],
  [300, 300],
] as const) {
  test.describe(`cover screen ${w}×${h}`, () => {
    test.use({ viewport: { width: w, height: h } });

    test('Home → Incline dumbbell press in 4 taps, within the cover-screen rules', async ({ page }) => {
      await connect(page);
      await page.goto('./');
      await expect(page.locator('.tile', { hasText: 'Push' })).toBeVisible();
      await expect(page.getByTestId('banner')).toHaveCount(0);
      await expectCoverRules(page, 'home');
      await page.screenshot({ path: `${SHOTS}/${w}-1-home.png` });

      await tap(page, 'Push');
      await expect(page.getByTestId('title')).toHaveText('Push');
      await expectCoverRules(page, 'push');
      await page.screenshot({ path: `${SHOTS}/${w}-2-push.png` });

      await tap(page, 'Chest');
      await expect(page.getByTestId('back')).toContainText('Push');
      await expectCoverRules(page, 'chest');
      await page.screenshot({ path: `${SHOTS}/${w}-3-chest.png` });

      await tap(page, 'Incline press');
      await expectCoverRules(page, 'incline');
      await page.screenshot({ path: `${SHOTS}/${w}-4-incline.png` });

      await tap(page, 'Incline dumbbell press');
      await expect(page.getByTestId('exercise-name')).toHaveText('Incline dumbbell press');
      await expect(page.getByTestId('last-time')).toHaveText('Last: 30×10, 30×9, 27.5×10');
      await expectCoverRules(page, 'log');
      await page.screenshot({ path: `${SHOTS}/${w}-5-log.png` });
      expect(page.url()).toContain('#/x/ex_incline_db_press');

      // back chip walks up one level at a time
      await page.getByTestId('back').click();
      await expect(page.getByTestId('title')).toHaveText('Incline press');
    });

    test('one column: buttons stacked, list scrolls, never smaller than 64 px', async ({ page }) => {
      await connect(page);
      await page.goto('./#/c/cat_pull_biceps');
      await expect(page.locator('.tile')).toHaveCount(5);
      await expectCoverRules(page, 'biceps');
      const grid = page.locator('.grid');
      const shape = await grid.evaluate((g) => {
        const rects = [...g.children].map((c) => c.getBoundingClientRect());
        return {
          rows: new Set(rects.map((r) => Math.round(r.top))).size,
          fullWidth: rects.every((r) => Math.abs(r.width - g.clientWidth) < 1),
          scrolls: g.scrollHeight > g.clientHeight,
        };
      });
      expect(shape).toEqual({ rows: 5, fullWidth: true, scrolls: true });
      await page.screenshot({ path: `${SHOTS}/${w}-6-biceps.png` });
      await grid.evaluate((g) => g.scrollTo(0, g.scrollHeight));
      await expect(page.locator('.tile', { hasText: 'Preacher curl' })).toBeInViewport();
      await expectCoverRules(page, 'biceps scrolled');
    });

    test('Settings and the viewport overlay', async ({ page }) => {
      await connect(page);
      await page.goto('./');
      await page.getByRole('button', { name: 'Settings' }).click();
      await expect(page.getByTestId('connect-status')).toContainText('Connected');
      await page.screenshot({ path: `${SHOTS}/${w}-8-settings.png` });
      // accent picker: applies at once and survives a reload
      await page.getByRole('button', { name: 'Teal' }).click();
      await expect(page.locator('html')).toHaveAttribute('data-accent', 'teal');
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-accent', 'teal');
      await page.getByRole('button', { name: 'Amber' }).click();
      await expect(page.locator('html')).not.toHaveAttribute('data-accent', /.+/);
      await page.getByLabel('Show viewport').check();
      await page.getByTestId('back').click();
      await expect(page.getByTestId('viewport-overlay')).toContainText(`${w} × ${h}`);
      await expect(page.getByTestId('viewport-overlay')).toContainText('compact ON');
      await page.screenshot({ path: `${SHOTS}/${w}-7-overlay.png` });
    });
  });
}

test.describe('main screen (unfolded)', () => {
  test.use({ viewport: { width: 412, height: 915 } });

  test('breadcrumb, back and 56 px+ buttons, no compact mode', async ({ page }) => {
    await connect(page);
    await page.goto('./#/c/cat_push_chest_incline');
    await expect(page.locator('.crumbs')).toContainText('Home›Push›Chest›Incline press');
    const r = await layout(page);
    expect(r.compact).toBe(false);
    expect(r.pageScrolls).toBe(false);
    expect(r.tooSmall).toEqual([]);
    await page.screenshot({ path: `${SHOTS}/main-incline.png` });
    await page.locator('.crumbs a', { hasText: 'Push' }).click();
    await expect(page).toHaveURL(/#\/c\/cat_push$/);
    await page.screenshot({ path: `${SHOTS}/main-push.png` });
  });
});

test.describe('fold / unfold and reloads', () => {
  test('unfolding keeps the same screen; a cold start returns to the last screen', async ({ page }) => {
    await connect(page);
    await page.setViewportSize({ width: 340, height: 340 });
    await page.goto('./');
    await tap(page, 'Legs');
    await tap(page, 'Quads');
    await expect(page.getByTestId('title')).toHaveText('Quads');

    // unfold: the window grows, the app leaves compact mode on the same screen
    await page.setViewportSize({ width: 412, height: 915 });
    await expect(page.locator('.crumbs .here')).toHaveText('Quads');
    expect(await page.evaluate(() => document.documentElement.classList.contains('compact'))).toBe(false);

    // the OS reloads the page
    await page.reload();
    await expect(page.locator('.crumbs .here')).toHaveText('Quads');

    // a cold start without a hash (launcher icon) lands where we were
    await page.goto('./');
    await expect(page).toHaveURL(/#\/c\/cat_legs_quads$/);
  });

  test('a link to a button that no longer exists goes Home', async ({ page }) => {
    await connect(page);
    await page.setViewportSize({ width: 340, height: 340 });
    await page.goto('./#/c/cat_does_not_exist');
    await expect(page).toHaveURL(/#\/$/);
    await expect(page.locator('.tile', { hasText: 'Push' })).toBeVisible();
  });
});

test.describe('not connected / bad token', () => {
  test.use({ viewport: { width: 340, height: 340 } });

  test('without an API the default tree shows as a demo', async ({ page }) => {
    await page.goto('./');
    await expect(page.getByTestId('banner')).toContainText('Demo buttons');
    await tap(page, 'Push');
    await expect(page.getByTestId('title')).toHaveText('Push');
  });

  test('a wrong token shows the error with a way to retry', async ({ page }) => {
    await connect(page, 'wrong-token');
    await page.goto('./');
    await expect(page.getByTestId('load-error')).toContainText('wrong token');
    await expectCoverRules(page, 'error');
  });

  test('the cached tree is shown when the API is unreachable', async ({ page, context }) => {
    await connect(page);
    await page.goto('./');
    await expect(page.locator('.tile', { hasText: 'Push' })).toBeVisible();
    await context.route(`${API}**`, (r) => r.abort());
    await page.reload();
    await expect(page.locator('.tile', { hasText: 'Push' })).toBeVisible();
    await expect(page.getByTestId('banner')).toContainText('Offline');
  });
});
