/**
 * Backend tests: the real backend/*.gs code running against an in-memory Sheet
 * (tests/gas/fake-gas.mjs). Covers the server side of the plan's acceptance tests.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { createBackend, type FakeBackend } from './gas/fake-gas.mjs';

const TOKEN = 'test-token';
/** Local Bucharest wall-clock (December, UTC+2) → epoch ms. */
const at = (day: number, hhmmss: string) => {
  const [h, m, s = '0'] = hhmmss.split(':');
  return Date.UTC(2026, 11, day, Number(h) - 2, Number(m), Number(s));
};
const iso = (ms: number) => new Date(ms).toISOString();

let b: FakeBackend;
let n = 0;
const newId = () => `log-${String(++n).padStart(6, '0')}`;

function log(ms: number, extra: Record<string, unknown> = {}) {
  return b.post({ action: 'log', token: TOKEN, log_id: newId(), logged_at_utc: iso(ms), exercise_id: 'ex_incline_db_press', weight_kg: 30, reps: 10, ...extra });
}
const logRows = () => b.sheet('Logs').rows();
const sessionRows = () => b.sheet('Sessions').rows();

beforeEach(() => {
  b = createBackend({ token: TOKEN, quiet: true });
  b.setup();
  b.setNow(at(12, '12:00'));
});

describe('setup()', () => {
  it('creates the four tabs with headers and seeds the default tree', () => {
    expect(b.sheet('Logs').data[0]).toEqual(['log_id', 'logged_at_utc', 'date', 'time', 'session_id', 'exercise_id', 'exercise_name', 'path', 'weight_kg', 'reps', 'set_no', 'deleted']);
    expect(b.sheet('Tree').rows()).toHaveLength(134);
    expect(b.sheet('Settings').rows().map((r) => [r.key, r.value])).toEqual([
      ['session_window_hours', 5],
      ['unit', 'kg'],
      ['weight_step', 2.5],
      ['tree_version', 1],
    ]);
  });

  it('is safe to run twice and creates a token only when missing', () => {
    const fresh = createBackend({ token: null, quiet: true });
    expect(fresh.setup().tokenCreated).toBe(true);
    expect(fresh.props.get('API_TOKEN')).toMatch(/^[0-9a-f]{64}$/);
    expect(fresh.setup()).toEqual({ seeded: 0, tokenCreated: false });
    expect(fresh.sheet('Tree').rows()).toHaveLength(134);
  });
});

describe('auth', () => {
  it('a wrong token gets unauthorized and writes nothing', () => {
    const before = b.sheet('Logs').writes;
    const r = b.post({ action: 'log', token: 'nope', log_id: newId(), logged_at_utc: iso(at(12, '10:00')), exercise_id: 'ex_incline_db_press', weight_kg: 30, reps: 10 });
    expect(r).toMatchObject({ ok: false, error: 'unauthorized' });
    expect(b.get({ action: 'bootstrap', token: 'nope' })).toMatchObject({ ok: false, error: 'unauthorized' });
    expect(b.post({ action: 'log' })).toMatchObject({ ok: false, error: 'unauthorized' });
    expect(logRows()).toHaveLength(0);
    expect(b.sheet('Logs').writes).toBe(before);
  });

  it('rejects everything when no token has been set up', () => {
    const fresh = createBackend({ token: null, quiet: true });
    fresh.setup();
    fresh.props.delete('API_TOKEN');
    expect(fresh.get({ action: 'ping', token: '' })).toMatchObject({ ok: false, error: 'unauthorized' });
  });

  it('bad JSON and unknown actions are invalid', () => {
    expect(b.post('not json')).toMatchObject({ ok: false, error: 'invalid' });
    expect(b.post({ action: 'nope', token: TOKEN })).toMatchObject({ ok: false, error: 'invalid' });
  });
});

describe('log', () => {
  it('writes a readable row and returns session and set number', () => {
    const r = log(at(10, '10:38'), { weight_kg: 30, reps: 10 });
    expect(r).toMatchObject({ ok: true, session_id: 'S-20261210-1038', set_no: 1, duplicate: false });
    expect(logRows()[0]).toMatchObject({
      logged_at_utc: '2026-12-10T08:38:00Z',
      date: '2026-12-10',
      time: '10:38',
      session_id: 'S-20261210-1038',
      exercise_id: 'ex_incline_db_press',
      exercise_name: 'Incline dumbbell press',
      path: 'Push > Chest > Incline press',
      weight_kg: 30,
      reps: 10,
      set_no: 1,
      deleted: false,
    });
  });

  it('10 sets over 3 hours land in one session with one Sessions row showing 10 sets', () => {
    for (let i = 0; i < 10; i++) log(at(10, '10:00') + i * 20 * 60000);
    expect(new Set(logRows().map((r) => r.session_id))).toEqual(new Set(['S-20261210-1000']));
    expect(sessionRows()).toEqual([
      { session_id: 'S-20261210-1000', start_utc: '2026-12-10T08:00:00Z', end_utc: '2026-12-10T11:00:00Z', date: '2026-12-10', start_time: '10:00', sets: 10, split: 'Push' },
    ]);
    expect(logRows().map((r) => r.set_no)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('first set + 4:59:59 joins; first set + 5:00:00 starts a new session', () => {
    log(at(10, '10:00'));
    expect(log(at(10, '14:59:59')).session_id).toBe('S-20261210-1000');
    expect(log(at(10, '15:00:00')).session_id).toBe('S-20261210-1500');
    expect(sessionRows().map((r) => [r.session_id, r.sets])).toEqual([
      ['S-20261210-1000', 2],
      ['S-20261210-1500', 1],
    ]);
  });

  it('a workout from 23:00 to 01:30 is one session', () => {
    log(at(10, '23:00'));
    log(at(11, '00:15'));
    expect(log(at(11, '01:30')).session_id).toBe('S-20261210-2300');
    expect(sessionRows()).toHaveLength(1);
  });

  it('logging the same log_id twice creates one row and returns duplicate: true', () => {
    const body = { action: 'log', token: TOKEN, log_id: 'dup-000001', logged_at_utc: iso(at(10, '10:00')), exercise_id: 'ex_dips', weight_kg: 0, reps: 12 };
    const first = b.post(body);
    const second = b.post(body);
    expect(first).toMatchObject({ ok: true, duplicate: false, set_no: 1 });
    expect(second).toMatchObject({ ok: true, duplicate: true, set_no: 1, session_id: first.session_id });
    expect(logRows()).toHaveLength(1);
  });

  it('a queued set from earlier in the day, synced late, lands in the right session and renumbers', () => {
    const a = log(at(10, '10:00'));
    const c = log(at(10, '10:20'));
    const late = log(at(10, '10:10')); // was offline
    expect(late).toMatchObject({ ok: true, session_id: 'S-20261210-1000', set_no: 2 });
    expect(late.changed).toEqual([{ log_id: c.log_id, session_id: 'S-20261210-1000', set_no: 3 }]);
    const byId = Object.fromEntries(logRows().map((r) => [r.log_id, r.set_no]));
    expect([byId[a.log_id], byId[late.log_id], byId[c.log_id]]).toEqual([1, 2, 3]);
    expect(sessionRows()[0].sets).toBe(3);
  });

  it('a late set before the session start renames the session and fixes the Sessions tab', () => {
    log(at(10, '10:00'));
    log(at(10, '10:30'));
    log(at(10, '09:50'));
    expect(new Set(logRows().map((r) => r.session_id))).toEqual(new Set(['S-20261210-0950']));
    expect(sessionRows()).toEqual([expect.objectContaining({ session_id: 'S-20261210-0950', sets: 3, start_time: '09:50' })]);
  });

  it('two sets with the same timestamp get set_no 1 and 2 whatever their ids', () => {
    const ts = iso(at(10, '10:00'));
    const body = { action: 'log', token: TOKEN, logged_at_utc: ts, exercise_id: 'ex_dips', weight_kg: 0, reps: 1 };
    // second id sorts BEFORE the first: the tie-break must not leave two "set 1"s
    b.post({ ...body, log_id: 'ffff-0000-0001' });
    const second = b.post({ ...body, log_id: 'aaaa-0000-0002' });
    expect(second.ok).toBe(true);
    expect(logRows().map((r) => r.set_no).sort()).toEqual([1, 2]);
    expect(sessionRows()[0].sets).toBe(2);
  });

  it('validates weight, reps, exercise and time', () => {
    const now = at(12, '12:00');
    expect(log(now, { weight_kg: 501 })).toMatchObject({ ok: false, error: 'invalid' });
    expect(log(now, { weight_kg: -1 })).toMatchObject({ ok: false, error: 'invalid' });
    expect(log(now, { weight_kg: null })).toMatchObject({ ok: false, error: 'invalid' });
    expect(log(now, { reps: 0 })).toMatchObject({ ok: false, error: 'invalid' });
    expect(log(now, { reps: 101 })).toMatchObject({ ok: false, error: 'invalid' });
    expect(log(now, { reps: 8.5 })).toMatchObject({ ok: false, error: 'invalid' });
    expect(log(now, { exercise_id: 'ex_nope' })).toMatchObject({ ok: false, error: 'not_found' });
    expect(log(now, { exercise_id: 'cat_push' })).toMatchObject({ ok: false, error: 'invalid' });
    expect(log(now + 11 * 60000)).toMatchObject({ ok: false, error: 'invalid' });
    expect(log(now + 9 * 60000)).toMatchObject({ ok: true });
    expect(log(now - 8 * 24 * 3600000)).toMatchObject({ ok: false, error: 'invalid' });
    expect(log(now - 8 * 24 * 3600000, { backfill: true })).toMatchObject({ ok: true });
    expect(log(now, { weight_kg: 0 })).toMatchObject({ ok: true }); // bodyweight
    expect(logRows()).toHaveLength(3);
  });

  it('uses the lock around writes', () => {
    log(at(10, '10:00'));
    expect(b.lockState.waits).toBe(1);
    expect(b.lockState.held).toBe(false);
  });

  it('grows the sheet past its initial 1000 rows', () => {
    const sheet = b.sheet('Logs');
    sheet.maxRows = 3;
    for (let i = 0; i < 5; i++) expect(log(at(10, '10:00') + i * 60000).ok).toBe(true);
    expect(logRows()).toHaveLength(5);
  });
});

describe('logBatch', () => {
  it('returns one result per log, in order, and syncs an airplane-mode burst correctly', () => {
    const logs = [0, 3, 6, 9, 12].map((m) => ({ log_id: newId(), logged_at_utc: iso(at(10, '10:00') + m * 60000), exercise_id: 'ex_bb_bench_press', weight_kg: 60, reps: 8 }));
    const r = b.post({ action: 'logBatch', token: TOKEN, logs });
    expect(r.ok).toBe(true);
    expect(r.results.map((x: { log_id: string }) => x.log_id)).toEqual(logs.map((l) => l.log_id));
    expect(r.results.map((x: { set_no: number }) => x.set_no)).toEqual([1, 2, 3, 4, 5]);
    expect(logRows().map((x) => x.log_id)).toEqual(logs.map((l) => l.log_id));
    expect(sessionRows()).toHaveLength(1);
  });

  it('reports per-log errors without failing the rest, and de-duplicates retries', () => {
    const good = { log_id: newId(), logged_at_utc: iso(at(10, '10:00')), exercise_id: 'ex_dips', weight_kg: 0, reps: 10 };
    const bad = { log_id: newId(), logged_at_utc: iso(at(10, '10:01')), exercise_id: 'ex_dips', weight_kg: 0, reps: 0 };
    const r1 = b.post({ action: 'logBatch', token: TOKEN, logs: [good, bad, good] });
    expect(r1.results.map((x: { ok: boolean; duplicate?: boolean }) => [x.ok, x.duplicate])).toEqual([
      [true, false],
      [false, undefined],
      [true, true],
    ]);
    const r2 = b.post({ action: 'logBatch', token: TOKEN, logs: [good] });
    expect(r2.results[0]).toMatchObject({ ok: true, duplicate: true, set_no: 1 });
    expect(logRows()).toHaveLength(1);
  });

  it('handles a batch whose sets arrive out of order', () => {
    const later = log(at(10, '10:30'), { exercise_id: 'ex_dips' });
    const logs = ['10:00', '10:10'].map((t) => ({ log_id: newId(), logged_at_utc: iso(at(10, t)), exercise_id: 'ex_dips', weight_kg: 0, reps: 10 }));
    const r = b.post({ action: 'logBatch', token: TOKEN, logs });
    expect(r.results.map((x: { set_no: number }) => x.set_no)).toEqual([1, 2]);
    expect(r.changed).toEqual([{ log_id: later.log_id, session_id: 'S-20261210-1000', set_no: 3 }]);
  });
});

describe('editLog / deleteLog / history', () => {
  it('edits weight and reps in place', () => {
    const r = log(at(10, '10:00'));
    const e = b.post({ action: 'editLog', token: TOKEN, log_id: r.log_id, weight_kg: 32.5, reps: 8 });
    expect(e.log).toMatchObject({ weight_kg: 32.5, reps: 8, set_no: 1 });
    expect(logRows()[0]).toMatchObject({ weight_kg: 32.5, reps: 8 });
    expect(b.post({ action: 'editLog', token: TOKEN, log_id: r.log_id, reps: 0 })).toMatchObject({ ok: false, error: 'invalid' });
    expect(b.post({ action: 'editLog', token: TOKEN, log_id: 'missing-123', reps: 5 })).toMatchObject({ ok: false, error: 'not_found' });
  });

  it('moves a set to another exercise: name, path and set numbers follow', () => {
    const ids = ['10:00', '10:05', '10:10'].map((t) => log(at(10, t)).log_id);
    log(at(10, '10:15'), { exercise_id: 'ex_single_arm_pushdown' });
    const e = b.post({ action: 'editLog', token: TOKEN, log_id: ids[1], exercise_id: 'ex_single_arm_pushdown', reps: 9 });
    expect(e).toMatchObject({ ok: true, log: { exercise_id: 'ex_single_arm_pushdown', exercise_name: 'Single-arm pushdown', reps: 9, set_no: 1 } });
    // the moved set came first in its new exercise; the old exercise closes the gap
    expect(e.changed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ log_id: ids[2], set_no: 2 }),
        expect.objectContaining({ set_no: 2 }),
      ]),
    );
    expect(logRows().map((r) => [r.exercise_id, r.path, r.set_no])).toEqual([
      ['ex_incline_db_press', 'Push > Chest > Incline press', 1],
      ['ex_single_arm_pushdown', 'Push > Triceps > Pushdown', 1],
      ['ex_incline_db_press', 'Push > Chest > Incline press', 2],
      ['ex_single_arm_pushdown', 'Push > Triceps > Pushdown', 2],
    ]);
    // same exercise again: nothing to do; a category or unknown id is refused
    expect(b.post({ action: 'editLog', token: TOKEN, log_id: ids[1], exercise_id: 'ex_single_arm_pushdown' })).toMatchObject({ ok: true, changed: [] });
    expect(b.post({ action: 'editLog', token: TOKEN, log_id: ids[1], exercise_id: 'cat_push' })).toMatchObject({ ok: false, error: 'invalid' });
    expect(b.post({ action: 'editLog', token: TOKEN, log_id: ids[1], exercise_id: 'ex_nope' })).toMatchObject({ ok: false, error: 'not_found' });
  });

  it('deletes softly, renumbers set_no and updates the Sessions row', () => {
    const ids = ['10:00', '10:05', '10:10'].map((t) => log(at(10, t)).log_id);
    const d = b.post({ action: 'deleteLog', token: TOKEN, log_id: ids[1] });
    expect(d).toMatchObject({ ok: true, changed: [{ log_id: ids[2], set_no: 2 }] });
    expect(logRows().map((r) => [r.deleted, r.set_no])).toEqual([
      [false, 1],
      [true, 2],
      [false, 2],
    ]);
    expect(sessionRows()[0].sets).toBe(2);
    expect(b.post({ action: 'deleteLog', token: TOKEN, log_id: ids[1] })).toMatchObject({ ok: true, alreadyDeleted: true });
  });

  it('undo of the only set removes the Sessions row', () => {
    const r = log(at(10, '10:00'));
    b.post({ action: 'deleteLog', token: TOKEN, log_id: r.log_id });
    expect(sessionRows()).toHaveLength(0);
    expect(logRows()).toHaveLength(1);
  });

  it('history lists recent sets for one exercise, newest first, without deleted ones', () => {
    log(at(9, '10:00'), { weight_kg: 25 });
    log(at(10, '10:00'), { weight_kg: 27.5 });
    const gone = log(at(10, '10:05'), { weight_kg: 99 });
    log(at(10, '10:10'), { exercise_id: 'ex_dips', weight_kg: 0 });
    b.post({ action: 'deleteLog', token: TOKEN, log_id: gone.log_id });
    const h = b.get({ action: 'history', token: TOKEN, exercise_id: 'ex_incline_db_press' });
    expect(h.sets.map((s: { weight_kg: number }) => s.weight_kg)).toEqual([27.5, 25]);
    expect(b.get({ action: 'history', token: TOKEN, exercise_id: 'ex_incline_db_press', limit: 1 }).sets).toHaveLength(1);
  });
});

describe('bootstrap', () => {
  it('returns tree, settings, the open session and last time per exercise', () => {
    // previous session (day 9): 2 sets; today (day 12, open): 1 set
    log(at(9, '18:00'), { weight_kg: 30, reps: 10 });
    log(at(9, '18:04'), { weight_kg: 30, reps: 9 });
    log(at(10, '18:00'), { exercise_id: 'ex_dips', weight_kg: 0, reps: 12 });
    log(at(12, '11:00'), { weight_kg: 32.5, reps: 8 });
    const r = b.get({ action: 'bootstrap', token: TOKEN });
    expect(r.ok).toBe(true);
    expect(r.tree).toHaveLength(134);
    expect(r.treeVersion).toBe(1);
    expect(r.settings).toMatchObject({ session_window_hours: 5, unit: 'kg', weight_step: 2.5 });
    expect(r.currentSession).toMatchObject({ id: 'S-20261212-1100', sets: 1 });
    expect(r.currentSession.logs[0]).toMatchObject({ weight_kg: 32.5, reps: 8, set_no: 1 });
    expect(r.lastByExercise.ex_incline_db_press.sets.map((s: { weight_kg: number; reps: number }) => `${s.weight_kg}x${s.reps}`)).toEqual(['30x10', '30x9']);
    expect(r.lastByExercise.ex_dips.session_id).toBe('S-20261210-1800');
  });

  it('has no current session once the window has passed', () => {
    log(at(12, '06:00'));
    b.setNow(at(12, '11:00'));
    expect(b.get({ action: 'bootstrap', token: TOKEN }).currentSession).toBeNull();
    expect(b.get({ action: 'bootstrap', token: TOKEN }).lastByExercise.ex_incline_db_press.sets).toHaveLength(1);
  });
});

describe('saveTree', () => {
  const tree = () => b.get({ action: 'bootstrap', token: TOKEN }).tree as Array<Record<string, unknown>>;
  const node = (id: string) => tree().find((n) => n.node_id === id)!;

  it('renaming changes the button but not exercise_name on past rows', () => {
    log(at(10, '10:00'));
    const r = b.post({ action: 'saveTree', token: TOKEN, baseVersion: 1, nodes: [{ ...node('ex_incline_db_press'), label: 'Incline DB press' }] });
    expect(r).toMatchObject({ ok: true, treeVersion: 2 });
    expect(node('ex_incline_db_press').label).toBe('Incline DB press');
    expect(logRows()[0].exercise_name).toBe('Incline dumbbell press');
    expect(log(at(10, '10:05')).ok).toBe(true);
    expect(logRows()[1].exercise_name).toBe('Incline DB press');
  });

  it('archiving hides a button but its old logs still show in history', () => {
    log(at(10, '10:00'));
    b.post({ action: 'saveTree', token: TOKEN, baseVersion: 1, nodes: [{ ...node('ex_incline_db_press'), archived: true }] });
    expect(node('ex_incline_db_press').archived).toBe(true);
    expect(b.get({ action: 'history', token: TOKEN, exercise_id: 'ex_incline_db_press' }).sets).toHaveLength(1);
  });

  it('adds new buttons and moves a subtree', () => {
    const r = b.post({
      action: 'saveTree', token: TOKEN, baseVersion: 1,
      nodes: [
        { node_id: 'cat_x1abc', parent_id: 'cat_push', label: 'Machines', kind: 'category', sort: 40 },
        { node_id: 'ex_x2abc', parent_id: 'cat_x1abc', label: 'Smith press', kind: 'exercise', sort: 10 },
        { ...node('cat_push_chest_fly'), parent_id: 'cat_x1abc' },
      ],
    });
    expect(r.ok).toBe(true);
    expect(b.sheet('Tree').rows()).toHaveLength(136);
    expect(log(at(10, '10:00'), { exercise_id: 'ex_cable_fly' }).ok).toBe(true);
    expect(logRows()[0].path).toBe('Push > Machines > Fly');
  });

  it('rejects a cycle, a duplicate sibling label and a stale baseVersion', () => {
    const cycle = b.post({ action: 'saveTree', token: TOKEN, baseVersion: 1, nodes: [{ ...node('cat_push'), parent_id: 'cat_push_chest_fly' }] });
    expect(cycle).toMatchObject({ ok: false, error: 'invalid' });
    expect(cycle.message).toMatch(/cycle/);

    const dup = b.post({ action: 'saveTree', token: TOKEN, baseVersion: 1, nodes: [{ ...node('cat_pull'), label: 'push' }] });
    expect(dup).toMatchObject({ ok: false, error: 'invalid' });
    expect(dup.message).toMatch(/same level/);

    expect(b.post({ action: 'saveTree', token: TOKEN, baseVersion: 1, nodes: [{ ...node('cat_pull'), label: 'Pulling' }] }).ok).toBe(true);
    const stale = b.post({ action: 'saveTree', token: TOKEN, baseVersion: 1, nodes: [{ ...node('cat_pull'), label: 'Pull' }] });
    expect(stale).toMatchObject({ ok: false, error: 'conflict' });
    expect(node('cat_pull').label).toBe('Pulling');
  });

  it('enforces label length, parent existence and kind-change rules', () => {
    const bad = (nodes: unknown[]) => b.post({ action: 'saveTree', token: TOKEN, baseVersion: 1, nodes });
    expect(bad([{ ...node('cat_pull'), label: '' }])).toMatchObject({ error: 'invalid' });
    expect(bad([{ ...node('cat_pull'), label: 'x'.repeat(41) }])).toMatchObject({ error: 'invalid' });
    expect(bad([{ node_id: 'ex_new1', parent_id: 'cat_nowhere', label: 'A', kind: 'exercise', sort: 1 }])).toMatchObject({ error: 'invalid' });
    expect(bad([{ node_id: 'ex_new1', parent_id: 'ex_dips', label: 'A', kind: 'exercise', sort: 1 }])).toMatchObject({ error: 'invalid' });
    expect(bad([{ ...node('cat_push_chest'), kind: 'exercise' }]).message).toMatch(/still has buttons/);
    log(at(10, '10:00'), { exercise_id: 'ex_dips' });
    expect(bad([{ ...node('ex_dips'), kind: 'category' }]).message).toMatch(/already has logged sets/);
    expect(bad([{ ...node('ex_leg_press'), kind: 'category' }]).ok).toBe(true);
  });
});

describe('saveSettings', () => {
  it('saves valid settings and rejects bad ones', () => {
    expect(b.post({ action: 'saveSettings', token: TOKEN, settings: { session_window_hours: 4, weight_step: 1.25 } })).toMatchObject({ ok: true, settings: { session_window_hours: 4, weight_step: 1.25 } });
    expect(b.post({ action: 'saveSettings', token: TOKEN, settings: { session_window_hours: 0 } })).toMatchObject({ ok: false, error: 'invalid' });
    expect(b.post({ action: 'saveSettings', token: TOKEN, settings: { tree_version: 99 } })).toMatchObject({ ok: false, error: 'invalid' });
  });

  it('the session window setting changes the rule', () => {
    b.post({ action: 'saveSettings', token: TOKEN, settings: { session_window_hours: 2 } });
    log(at(10, '10:00'));
    expect(log(at(10, '12:00')).session_id).toBe('S-20261210-1200');
  });
});
