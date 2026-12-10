import { describe, expect, it } from 'vitest';
import {
  assignSession,
  defaultSessionId,
  localParts,
  recomputeRange,
  renumber,
  setNumber,
  type SessionLog,
} from '../shared/session';

const W = 5; // session window, hours

/** Local Bucharest wall-clock → UTC ISO. December: Bucharest is UTC+2. */
function bt(day: number, hhmmss: string): string {
  const [h, m, s = '0'] = hhmmss.split(':');
  const ms = Date.UTC(2026, 11, day, Number(h) - 2, Number(m), Number(s));
  return new Date(ms).toISOString();
}

let seq = 0;
function log(ts: string, exercise_id = 'ex_a', extra: Partial<SessionLog> = {}): SessionLog {
  seq++;
  return { log_id: `id-${String(seq).padStart(4, '0')}`, logged_at_utc: ts, exercise_id, ...extra };
}

/** Feed logs in arrival order through assignSession/setNumber, like the backend fast path. */
function feed(logs: SessionLog[]): SessionLog[] {
  const done: SessionLog[] = [];
  for (const l of logs) {
    const a = assignSession(l.logged_at_utc, done, W);
    const entry = { ...l, session_id: a.session_id };
    entry.set_no = setNumber(entry, done);
    done.push(entry);
  }
  return done;
}

describe('localParts / session ids', () => {
  it('formats Bucharest local time', () => {
    expect(localParts(Date.parse(bt(10, '10:41')))).toEqual({ date: '2026-12-10', time: '10:41', compact: '20261210-1041' });
  });
  it('uses the local date across UTC midnight', () => {
    // 01:30 Bucharest on the 11th is 23:30 UTC on the 10th
    expect(localParts(Date.parse(bt(11, '01:30'))).date).toBe('2026-12-11');
  });
  it('builds S-yyyyMMdd-HHmm ids', () => {
    expect(defaultSessionId(Date.parse(bt(10, '10:38')))).toBe('S-20261210-1038');
  });
  it('handles summer time (UTC+3)', () => {
    expect(localParts(Date.UTC(2026, 6, 1, 7, 0)).time).toBe('10:00');
  });
});

describe('Session logic table', () => {
  const cases: Array<[string, string, string, 'same' | 'new']> = [
    ['10:00 → 12:59', bt(10, '10:00'), bt(10, '12:59'), 'same'],
    ['10:00 → 14:59:59', bt(10, '10:00'), bt(10, '14:59:59'), 'same'],
    ['10:00 → 15:00:00', bt(10, '10:00'), bt(10, '15:00:00'), 'new'],
    ['18:00 prev day → 09:00', bt(9, '18:00'), bt(10, '09:00'), 'new'],
    ['23:00 → 01:30 next day', bt(10, '23:00'), bt(11, '01:30'), 'same'],
  ];
  for (const [name, first, next, expected] of cases) {
    it(name, () => {
      const [a, b] = feed([log(first), log(next)]);
      if (expected === 'same') expect(b.session_id).toBe(a.session_id);
      else expect(b.session_id).not.toBe(a.session_id);
    });
  }

  it('measures from the session FIRST set, not the previous set', () => {
    // sets every hour from 10:00; 15:00 is 5h after the first set → new session
    const logs = feed(['10:00', '11:00', '12:00', '13:00', '14:00', '15:00'].map((t) => log(bt(10, t))));
    expect(new Set(logs.slice(0, 5).map((l) => l.session_id)).size).toBe(1);
    expect(logs[5].session_id).not.toBe(logs[0].session_id);
    expect(logs[5].session_id).toBe('S-20261210-1500');
  });

  it('first set ever opens a new session named after its local start', () => {
    const a = assignSession(bt(10, '10:38'), [], W);
    expect(a).toMatchObject({ isNew: true, session_id: 'S-20261210-1038' });
  });

  it('10 sets over 3 hours are one session', () => {
    const times = ['10:00', '10:20', '10:40', '11:00', '11:20', '11:40', '12:10', '12:30', '12:50', '13:00'];
    const logs = feed(times.map((t) => log(bt(10, t))));
    expect(new Set(logs.map((l) => l.session_id))).toEqual(new Set(['S-20261210-1000']));
  });

  it('ignores deleted logs when finding the current session', () => {
    const first = { ...log(bt(10, '08:00')), session_id: 'S-20261210-0800', deleted: true };
    const a = assignSession(bt(10, '12:00'), [first], W);
    expect(a.isNew).toBe(true);
  });
});

describe('setNumber', () => {
  it('counts sets per exercise within a session', () => {
    const logs = feed([
      log(bt(10, '10:00'), 'ex_bench'),
      log(bt(10, '10:03'), 'ex_bench'),
      log(bt(10, '10:10'), 'ex_fly'),
      log(bt(10, '10:15'), 'ex_bench'),
    ]);
    expect(logs.map((l) => l.set_no)).toEqual([1, 2, 1, 3]);
  });
  it('restarts at 1 in a new session', () => {
    const logs = feed([log(bt(9, '10:00'), 'ex_bench'), log(bt(10, '10:00'), 'ex_bench')]);
    expect(logs.map((l) => l.set_no)).toEqual([1, 1]);
  });
});

describe('renumber (after a delete)', () => {
  it('closes the gap without re-splitting', () => {
    const logs = feed([log(bt(10, '10:00')), log(bt(10, '10:05')), log(bt(10, '10:10'))]);
    logs[1].deleted = true;
    const changes = renumber(logs, [logs[0].session_id!]);
    expect(changes).toEqual([{ log_id: logs[2].log_id, session_id: logs[2].session_id, set_no: 2 }]);
  });
  it('deleting the first set does not split the session', () => {
    // 10:00, 14:00, 16:00 — deleting 10:00 leaves 14:00 and 16:00 in the 10:00 session (no re-split)
    const logs = feed([log(bt(10, '10:00')), log(bt(10, '14:00')), log(bt(10, '14:30'))]);
    logs[0].deleted = true;
    const changes = renumber(logs);
    expect(changes.every((c) => c.session_id === logs[0].session_id)).toBe(true);
    expect(changes.map((c) => c.set_no)).toEqual([1, 2]);
  });
});

describe('recomputeRange (out-of-order arrival)', () => {
  function apply(logs: SessionLog[], changes: ReturnType<typeof recomputeRange>) {
    const byId = new Map(logs.map((l) => [l.log_id, l]));
    for (const c of changes) Object.assign(byId.get(c.log_id)!, { session_id: c.session_id, set_no: c.set_no });
    return logs;
  }

  it('a late set from earlier in the session gets the right set_no and renumbers later ones', () => {
    const logs = feed([log(bt(10, '10:00'), 'ex_bench'), log(bt(10, '10:20'), 'ex_bench')]);
    const late = log(bt(10, '10:10'), 'ex_bench'); // queued offline, synced after 10:20
    logs.push(late);
    apply(logs, recomputeRange(logs, Date.parse(bt(10, '10:10')) - 24 * 3600_000, W));
    const byTime = [...logs].sort((a, b) => Date.parse(a.logged_at_utc as string) - Date.parse(b.logged_at_utc as string));
    expect(byTime.map((l) => l.session_id)).toEqual(Array(3).fill('S-20261210-1000'));
    expect(byTime.map((l) => l.set_no)).toEqual([1, 2, 3]);
  });

  it('a late set before the session start moves the start and renames the session', () => {
    const logs = feed([log(bt(10, '10:00')), log(bt(10, '10:30'))]);
    const late = log(bt(10, '09:50'));
    logs.push(late);
    const changes = recomputeRange(logs, Date.parse(bt(10, '09:50')) - 24 * 3600_000, W);
    apply(logs, changes);
    expect(new Set(logs.map((l) => l.session_id))).toEqual(new Set(['S-20261210-0950']));
    expect(late.set_no).toBe(1);
  });

  it('a late set can split a session that was too long', () => {
    // Logged: 10:00, 14:30 (same session). Late arrival: 06:00 → session S-0600 covers 10:00 (4h after 06:00),
    // and 14:30 is 8.5h after 06:00 → new session starting 14:30.
    const logs = feed([log(bt(10, '10:00')), log(bt(10, '14:30'))]);
    logs.push(log(bt(10, '06:00')));
    apply(logs, recomputeRange(logs, Date.parse(bt(10, '06:00')) - 24 * 3600_000, W));
    const ids = logs.map((l) => `${(l.logged_at_utc as string).slice(11, 16)} ${l.session_id}`).sort();
    expect(ids).toEqual(['04:00 S-20261210-0600', '08:00 S-20261210-0600', '12:30 S-20261210-1430']);
  });

  it('is stable: re-running over correctly assigned logs changes nothing', () => {
    const logs = feed([
      log(bt(9, '18:00')),
      log(bt(9, '19:00')),
      log(bt(10, '09:00')),
      log(bt(10, '23:00')),
      log(bt(11, '01:30')),
    ]);
    expect(recomputeRange(logs, Date.parse(bt(9, '00:00')), W)).toEqual([]);
  });

  it('keeps earlier sessions as context and only rewrites from fromTs', () => {
    const logs = feed([log(bt(10, '08:00')), log(bt(10, '09:00'))]);
    logs[0].session_id = 'S-hand-edited'; // before fromTs → must stay untouched
    logs[1].session_id = 'S-hand-edited';
    const changes = recomputeRange(logs, Date.parse(bt(10, '08:30')), W);
    expect(changes).toEqual([]); // 09:00 joins the context session started 08:00
  });

  it('assigns logs that have no session yet', () => {
    const a = log(bt(10, '10:00'));
    const changes = recomputeRange([a], 0, W);
    expect(changes).toEqual([{ log_id: a.log_id, session_id: 'S-20261210-1000', set_no: 1 }]);
  });
});
