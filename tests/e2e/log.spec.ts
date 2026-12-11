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

/** This exercise's sets anywhere in the Sheet, newest first, as "date time kg×reps#set_no". */
async function sheetHistory(page: Page, exerciseId: string): Promise<string[]> {
  const res = await page.request.get(`${API}?action=history&exercise_id=${exerciseId}&token=dev-token`);
  const b = await res.json();
  return b.sets.map((l: { date: string; time: string; weight_kg: number; reps: number; set_no: number }) => `${l.date} ${l.time} ${l.weight_kg}×${l.reps}#${l.set_no}`);
}

const cover = [
  { w: 340, h: 340, ex: 'ex_bb_bench_press', name: 'Barbell bench press', last: 'Last: 70×8, 70×7', prefill: ['70', '8'], seeded: 2 },
  { w: 300, h: 300, ex: 'ex_dips', name: 'Dips', last: 'Last: 0×12', prefill: ['0', '12'], seeded: 1 },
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

      // edit from the list: this session first, then the earlier (seeded) session
      await page.getByTestId('today-badge').click();
      await expect(page.getByTestId('history-day')).toHaveCount(1);
      await expect(page.getByTestId('set-row')).toHaveCount(1 + c.seeded);
      await expectCoverRules(page, 'set list');
      await page.screenshot({ path: `${SHOTS}/${c.w}-log-4-list.png` });
      await page.getByTestId('set-row').first().click();
      await expect(page.getByTestId('edit-line')).toHaveText('Editing set 1');
      await expectCoverRules(page, 'edit');
      // the exercise picker for moving a set fits the cover screen too
      await page.getByTestId('edit-move').click();
      await expect(page.locator('.tile').first()).toBeVisible();
      await expectCoverRules(page, 'move picker');
      await page.screenshot({ path: `${SHOTS}/${c.w}-log-6-move.png` });
      await page.getByRole('button', { name: 'Cancel move' }).click();
      await expect(page.getByTestId('edit-line')).toHaveText('Editing set 1');
      await page.getByRole('button', { name: 'More reps' }).click();
      await expect(num(page, 'reps')).toHaveText('6');
      await page.screenshot({ path: `${SHOTS}/${c.w}-log-5-edit.png` });
      await page.getByTestId('edit-save').click();
      await expect(page.getByTestId('toast')).toContainText('Set 1 updated');
      await expect.poll(() => sheetSets(page, c.ex)).toEqual(['75×6#1']);

      // delete needs a second tap
      await page.getByTestId('today-badge').click();
      await page.getByTestId('set-row').first().click();
      await page.getByTestId('edit-delete').click();
      await expect(page.getByTestId('edit-line')).toHaveText('Tap the bin again to delete');
      await page.getByTestId('edit-delete').click();
      await expect(page.getByTestId('toast')).toContainText('Set deleted');
      await expect(page.getByTestId('today-badge')).toHaveText('History');
      await expect.poll(() => sheetSets(page, c.ex)).toEqual([]);

      // adding a set at an earlier time: day list, then a time on the numpad
      await page.getByTestId('today-badge').click();
      await page.getByTestId('add-earlier').click();
      await expectCoverRules(page, 'days');
      await page.screenshot({ path: `${SHOTS}/${c.w}-log-7-days.png` });
      await page.getByRole('button', { name: 'Yesterday' }).click();
      await expectCoverRules(page, 'time keypad');
      for (const k of ['0', '9', '1', '5']) await key(page, k).click();
      await expect(page.getByTestId('keypad-done')).toHaveText('09:15');
      await page.screenshot({ path: `${SHOTS}/${c.w}-log-8-time.png` });
      await page.getByTestId('keypad-done').click();
      await expect(page.getByTestId('at-line')).toHaveText('Adding to Yesterday at 09:15');
      await expect(page.getByTestId('log-set')).toHaveText('Log at 09:15');
      await expectCoverRules(page, 'logging earlier');
      await page.getByRole('button', { name: 'Back to logging now' }).click();
      await expect(page.getByTestId('log-set')).toHaveText('Log set');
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
    await expect(page.getByTestId('today-list').getByTestId('set-row')).toHaveAttribute('data-state', 'pending');
    await page.screenshot({ path: `${SHOTS}/main-log-pending.png` });

    // still there after the OS reloads the page, values and all
    await page.reload();
    await expect(page.getByTestId('today-list').getByTestId('set-row')).toHaveAttribute('data-state', 'pending');
    await expect(num(page, 'weight')).toHaveText('12.5');

    await go(page, '#/settings');
    await expect(page.getByTestId('sync-status')).toContainText('1 set saved on this phone');
    await page.screenshot({ path: `${SHOTS}/main-settings-pending.png` });

    await context.unroute(`${API}**`);
    await page.getByTestId('sync-now').click();
    await expect(page.getByTestId('sync-status')).toHaveText('All sets are in the Sheet.');
    await expect.poll(() => sheetSets(page, ex)).toEqual(['12.5×10#1']);

    await go(page, `#/x/${ex}`);
    await expect(page.getByTestId('today-list').getByTestId('set-row')).toHaveAttribute('data-state', 'synced');
    await page.screenshot({ path: `${SHOTS}/main-log-synced.png` });
  });
});

test.describe('fixing earlier sessions', () => {
  test.use({ viewport: { width: 412, height: 915 }, timezoneId: 'Europe/Bucharest' });

  test('move a set to another exercise, edit a set from an earlier session, add a set yesterday', async ({ page }) => {
    await connect(page);

    // 1. a set logged under the wrong exercise moves to the right one
    await page.goto('./#/x/ex_rope_pushdown');
    await expect(page.getByTestId('last-time')).toHaveText('No previous sets.');
    await page.getByTestId('weight-value').click();
    await page.keyboard.type('15');
    await page.keyboard.press('Enter');
    await page.getByTestId('log-set').click();
    await expect.poll(() => sheetSets(page, 'ex_rope_pushdown')).toEqual(['15×10#1']);
    await page.getByTestId('today-list').getByTestId('set-row').click();
    await page.getByTestId('edit-move').click();
    // the picker opens at the exercise's own category
    await expect(page.locator('.title')).toHaveText('Move to · Pushdown');
    await page.screenshot({ path: `${SHOTS}/main-move.png` });
    await page.locator('.tile', { hasText: 'Single-arm pushdown' }).click();
    await expect(page.getByTestId('edit-line')).toHaveText('Set 1 → Single-arm pushdown');
    await page.getByTestId('edit-save').click();
    await expect(page.getByTestId('toast')).toContainText('Set moved to Single-arm pushdown');
    await expect(page.getByTestId('today-list').getByTestId('set-row')).toHaveCount(0);
    await expect.poll(() => sheetSets(page, 'ex_single_arm_pushdown')).toEqual(['15×10#1']);
    expect(await sheetSets(page, 'ex_rope_pushdown')).toEqual([]);
    await go(page, '#/x/ex_single_arm_pushdown');
    await expect(page.getByTestId('today-list').getByTestId('set-row')).toHaveCount(1);

    // 2. a set from the seeded session two days ago, found in History, gets one more rep
    await go(page, '#/x/ex_incline_db_press');
    await page.getByTestId('today-badge').click();
    await expect(page.getByTestId('history-day')).toHaveCount(1);
    await page.screenshot({ path: `${SHOTS}/main-history.png` });
    const before = await sheetHistory(page, 'ex_incline_db_press');
    await page.getByTestId('set-row').first().click(); // newest first: set 3, 27.5×10
    await expect(page.getByTestId('edit-line')).toContainText('Editing set 3 ·');
    await page.getByRole('button', { name: 'More reps' }).click();
    await page.getByTestId('edit-save').click();
    await expect.poll(async () => (await sheetHistory(page, 'ex_incline_db_press'))[0]).toBe(before[0].replace('27.5×10#3', '27.5×11#3'));

    // 3. a set added yesterday at 18:30 lands on that day
    await page.getByTestId('today-badge').click();
    await page.getByTestId('add-earlier').click();
    await page.getByRole('button', { name: 'Yesterday' }).click();
    await page.keyboard.type('1830');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('at-line')).toHaveText('Adding to Yesterday at 18:30');
    await page.getByTestId('weight-value').click();
    await page.keyboard.type('32.5');
    await page.keyboard.press('Enter');
    await page.getByTestId('log-set').click();
    await expect(page.getByTestId('toast')).toContainText('Set added to Yesterday 18:30');
    await expect(page.getByTestId('at-line')).toHaveText('Adding to Yesterday at 18:31');
    // yyyy-MM-dd of yesterday in Bucharest (Sweden's locale writes dates that way)
    const yesterday = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Bucharest' }).format(new Date(Date.now() - 86_400_000));
    // editing the old set did not touch what is filled in: last time's first set, with the typed weight
    await expect.poll(async () => (await sheetHistory(page, 'ex_incline_db_press'))[0]).toBe(`${yesterday} 18:30 32.5×10#1`);
    // it is not part of today's session
    expect(await sheetSets(page, 'ex_incline_db_press')).toEqual([]);
    await page.getByTestId('today-badge').click();
    await expect(page.getByTestId('history-day').first()).toContainText('Yesterday');
  });
});
