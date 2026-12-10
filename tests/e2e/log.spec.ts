/**
 * Milestone 4: the log screen. Weight and reps come from the app's own numpad (never the
 * Android keyboard), sets are saved on the phone first and synced to the (mock) Sheet.
 */
import { expect, test, type Page } from '@playwright/test';
import { API, connect, expectCoverRules, layout, SHOTS } from './helpers';

const num = (page: Page, kind: 'weight' | 'reps') => page.getByTestId(`${kind}-value`).locator('.num');
const key = (page: Page, k: string) => page.getByTestId('keypad').getByRole('button', { name: k === '⌫' ? 'Delete digit' : k, exact: true });
const go = (page: Page, hash: string) => page.evaluate((h) => (location.hash = h), hash);

/** This exercise's sets in the Sheet's open session, as "kg×reps#set_no". */
async function sheetSets(page: Page, exerciseId: string): Promise<string[]> {
  const res = await page.request.get(`${API}?action=bootstrap&token=dev-token`);
  const b = await res.json();
  return (b.currentSession?.logs ?? [])
    .filter((l: { exercise_id: string }) => l.exercise_id === exerciseId)
    .map((l: { weight_kg: number; reps: number; set_no: number }) => `${l.weight_kg}×${l.reps}#${l.set_no}`);
}

const cover = [
  { w: 340, h: 340, ex: 'ex_bb_bench_press', name: 'Barbell bench press', last: 'Last: 70×8, 70×7', prefill: ['70', '8'] },
  { w: 300, h: 300, ex: 'ex_dips', name: 'Dips', last: 'Last: 0×12', prefill: ['0', '12'] },
] as const;

for (const c of cover) {
  test.describe(`cover screen ${c.w}×${c.h}`, () => {
    test.use({ viewport: { width: c.w, height: c.h } });

    test('numpad entry, steppers, log, undo, edit and delete', async ({ page }) => {
      await connect(page);
      await page.goto(`./#/x/${c.ex}`);
      await expect(page.getByTestId('last-time')).toHaveText(c.last);
      // pre-filled from the first set of last time
      await expect(num(page, 'weight')).toHaveText(c.prefill[0]);
      await expect(num(page, 'reps')).toHaveText(c.prefill[1]);
      // nothing on this screen can summon the system keyboard
      expect(await page.locator('input, textarea, [contenteditable]').count()).toBe(0);
      await expectCoverRules(page, 'log');
      await page.screenshot({ path: `${SHOTS}/${c.w}-log-1.png` });

      // weight from the numpad: the first key replaces the old value
      await page.getByTestId('weight-value').click();
      await expect(page.getByTestId('keypad')).toBeVisible();
      await expectCoverRules(page, 'keypad');
      for (const k of ['7', '2', '.', '5']) await key(page, k).click();
      await expect(page.getByTestId('keypad-done')).toHaveText('72.5 kg');
      await page.screenshot({ path: `${SHOTS}/${c.w}-log-2-keypad.png` });
      await page.getByTestId('keypad-done').click();
      await expect(page.getByTestId('keypad')).toHaveCount(0);
      await expect(num(page, 'weight')).toHaveText('72.5');

      // reps: whole numbers only, so no decimal point key
      await page.getByTestId('reps-value').click();
      await expect(key(page, '.')).toHaveCount(0);
      await key(page, '6').click();
      await page.getByTestId('keypad-done').click();
      await expect(num(page, 'reps')).toHaveText('6');

      // − / + steppers: weight by the Sheet's weight step (2.5), reps by 1
      await page.getByRole('button', { name: 'More weight' }).click();
      await expect(num(page, 'weight')).toHaveText('75');
      await page.getByRole('button', { name: 'Less reps' }).click();
      await expect(num(page, 'reps')).toHaveText('5');

      // log: toast, badge, and the set reaches the Sheet
      await page.getByTestId('log-set').click();
      await expect(page.getByTestId('toast')).toContainText('Set 1 logged');
      await expect(page.getByTestId('today-badge')).toHaveText('1 set');
      await expectCoverRules(page, 'toast');
      await page.screenshot({ path: `${SHOTS}/${c.w}-log-3-logged.png`, animations: 'disabled' });
      await expect.poll(() => sheetSets(page, c.ex)).toEqual(['75×5#1']);
      // the fields keep their values for the next set
      await expect(num(page, 'weight')).toHaveText('75');

      // a second set, undone from the toast
      await page.getByTestId('log-set').click();
      await expect(page.getByTestId('toast')).toContainText('Set 2 logged');
      await expect(page.getByTestId('today-badge')).toHaveText('2 sets');
      await page.getByTestId('toast').getByRole('button', { name: 'Undo' }).click();
      await expect(page.getByTestId('today-badge')).toHaveText('1 set');
      await expect.poll(() => sheetSets(page, c.ex)).toEqual(['75×5#1']);

      // the session shows on Home as a chip
      await go(page, '#/');
      await expect(page.getByTestId('session-chips')).toContainText(c.name);
      await expect(page.getByTestId('session-status')).toContainText('1 set');
      await page.getByTestId('session-chips').getByRole('button', { name: c.name }).click();

      // edit from the list
      await page.getByTestId('today-badge').click();
      await expect(page.getByTestId('set-row')).toHaveCount(1);
      await expectCoverRules(page, 'set list');
      await page.screenshot({ path: `${SHOTS}/${c.w}-log-4-list.png` });
      await page.getByTestId('set-row').click();
      await expect(page.getByTestId('edit-line')).toHaveText('Editing set 1');
      await expectCoverRules(page, 'edit');
      await page.getByRole('button', { name: 'More reps' }).click();
      await expect(num(page, 'reps')).toHaveText('6');
      await page.screenshot({ path: `${SHOTS}/${c.w}-log-5-edit.png` });
      await page.getByTestId('edit-save').click();
      await expect(page.getByTestId('toast')).toContainText('Set 1 updated');
      await expect.poll(() => sheetSets(page, c.ex)).toEqual(['75×6#1']);

      // delete needs a second tap
      await page.getByTestId('today-badge').click();
      await page.getByTestId('set-row').click();
      await page.getByTestId('edit-delete').click();
      await expect(page.getByTestId('edit-line')).toHaveText('Tap the bin again to delete');
      await page.getByTestId('edit-delete').click();
      await expect(page.getByTestId('toast')).toContainText('Set deleted');
      await expect(page.getByTestId('today-badge')).toHaveCount(0);
      await expect.poll(() => sheetSets(page, c.ex)).toEqual([]);
    });
  });
}

test.describe('main screen (unfolded)', () => {
  test.use({ viewport: { width: 412, height: 915 } });

  test('offline: the set waits on the phone, survives a reload, then syncs', async ({ page, context }) => {
    const ex = 'ex_db_curl';
    await connect(page);
    await page.goto(`./#/x/${ex}`);
    await expect(page.getByTestId('last-time')).toHaveText('No previous sets.');
    await expect(num(page, 'weight')).toHaveText('0');
    await expect(num(page, 'reps')).toHaveText('10');
    const r = await layout(page);
    expect(r.compact).toBe(false);
    expect(r.pageScrolls).toBe(false);
    expect(r.tooSmall).toEqual([]);

    await context.route(`${API}**`, (route) => route.abort());

    // a hardware keyboard works too (desktop): digits, then Enter
    await page.getByTestId('weight-value').click();
    await expect(page.getByTestId('keypad-value')).toHaveText('0kg');
    await page.screenshot({ path: `${SHOTS}/main-log-keypad.png` });
    await page.keyboard.type('12.5');
    await expect(page.getByTestId('keypad-value')).toHaveText('12.5kg');
    await page.keyboard.press('Enter');
    await expect(num(page, 'weight')).toHaveText('12.5');

    // out-of-range reps are refused in the Done button, Escape keeps the old value
    await page.getByTestId('reps-value').click();
    await key(page, '0').click();
    await page.getByTestId('keypad-done').click();
    await expect(page.getByTestId('keypad-done')).toHaveText('1–100 reps');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('keypad')).toHaveCount(0);
    await expect(num(page, 'reps')).toHaveText('10');

    await page.getByTestId('log-set').click();
    await expect(page.getByTestId('set-row')).toHaveAttribute('data-state', 'pending');
    await page.screenshot({ path: `${SHOTS}/main-log-pending.png` });

    // still there after the OS reloads the page, values and all
    await page.reload();
    await expect(page.getByTestId('set-row')).toHaveAttribute('data-state', 'pending');
    await expect(num(page, 'weight')).toHaveText('12.5');

    await go(page, '#/settings');
    await expect(page.getByTestId('sync-status')).toContainText('1 set saved on this phone');
    await page.screenshot({ path: `${SHOTS}/main-settings-pending.png` });

    await context.unroute(`${API}**`);
    await page.getByTestId('sync-now').click();
    await expect(page.getByTestId('sync-status')).toHaveText('All sets are in the Sheet.');
    await expect.poll(() => sheetSets(page, ex)).toEqual(['12.5×10#1']);

    await go(page, `#/x/${ex}`);
    await expect(page.getByTestId('set-row')).toHaveAttribute('data-state', 'synced');
    await page.screenshot({ path: `${SHOTS}/main-log-synced.png` });
  });
});
