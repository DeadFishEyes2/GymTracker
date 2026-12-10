/**
 * Session assignment and set numbering.
 *
 * Pure logic, no Google APIs and no DOM, so the same code runs:
 *  - in Vitest (tests/session.test.ts),
 *  - in the PWA (provisional session/set numbers while offline),
 *  - in Apps Script (bundled into backend/Session.gs as the global `SessionLogic`).
 *
 * Rule: a set joins the current session if it is strictly less than
 * `windowHours` after that session's FIRST set; otherwise it opens a new
 * session. Session ids come from the session's start time, so re-running the
 * assignment over the same logs always gives the same ids.
 */

export const DEFAULT_TZ = 'Europe/Bucharest';
export const HOUR_MS = 3_600_000;

export interface SessionLog {
  log_id: string;
  /** ISO-8601 UTC string or epoch ms. */
  logged_at_utc: string | number;
  exercise_id: string;
  session_id?: string;
  set_no?: number;
  deleted?: boolean;
}

export interface Assignment {
  log_id: string;
  session_id: string;
  set_no: number;
}

export type SessionIdFn = (startMs: number) => string;

export function toMs(ts: string | number | Date): number {
  if (typeof ts === 'number') return ts;
  const ms = typeof ts === 'string' ? Date.parse(ts) : ts.getTime();
  if (Number.isNaN(ms)) throw new Error('Bad timestamp: ' + String(ts));
  return ms;
}

const formatters: Record<string, Intl.DateTimeFormat> = {};

/** Local date/time parts in `tz` (default Europe/Bucharest). */
export function localParts(ms: number, tz: string = DEFAULT_TZ) {
  let f = formatters[tz];
  if (!f) {
    f = formatters[tz] = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  }
  const p: Record<string, string> = {};
  for (const part of f.formatToParts(new Date(ms))) p[part.type] = part.value;
  return {
    /** 2026-12-10 */
    date: `${p.year}-${p.month}-${p.day}`,
    /** 10:41 */
    time: `${p.hour}:${p.minute}`,
    /** 20261210-1041 */
    compact: `${p.year}${p.month}${p.day}-${p.hour}${p.minute}`,
  };
}

/** `S-<local yyyyMMdd-HHmm of the session's first set>` */
export function defaultSessionId(startMs: number, tz: string = DEFAULT_TZ): string {
  return 'S-' + localParts(startMs, tz).compact;
}

function compareLogs(a: SessionLog, b: SessionLog): number {
  const d = toMs(a.logged_at_utc) - toMs(b.logged_at_utc);
  if (d !== 0) return d;
  return a.log_id < b.log_id ? -1 : a.log_id > b.log_id ? 1 : 0;
}

/** Non-deleted logs, oldest first (ties broken by log_id so order is stable). */
export function liveSorted<T extends SessionLog>(logs: readonly T[]): T[] {
  return logs.filter((l) => !l.deleted).sort(compareLogs);
}

/**
 * Which session does a set logged at `newTs` belong to?
 * `logs` must not contain the new set itself.
 */
export function assignSession(
  newTs: string | number,
  logs: readonly SessionLog[],
  windowHours: number,
  makeId: SessionIdFn = (ms) => defaultSessionId(ms),
): { session_id: string; isNew: boolean; start: number } {
  const t = toMs(newTs);
  const live = liveSorted(logs);

  let prev: SessionLog | undefined;
  for (const l of live) {
    if (toMs(l.logged_at_utc) <= t) prev = l;
    else break;
  }
  if (!prev || !prev.session_id) return { session_id: makeId(t), isNew: true, start: t };

  const sid = prev.session_id;
  let start = Infinity;
  for (const l of live) if (l.session_id === sid) start = Math.min(start, toMs(l.logged_at_utc));

  if (t - start < windowHours * HOUR_MS) return { session_id: sid, isNew: false, start };
  return { session_id: makeId(t), isNew: true, start: t };
}

/**
 * Nth set of this exercise in this session: earlier non-deleted logs with the
 * same session_id and exercise_id, plus 1. `entry` needs its session_id set.
 */
export function setNumber(
  entry: Pick<SessionLog, 'log_id' | 'logged_at_utc' | 'exercise_id' | 'session_id'>,
  logs: readonly SessionLog[],
): number {
  const probe = entry as SessionLog;
  let n = 1;
  for (const l of logs) {
    if (l.deleted || l.log_id === entry.log_id) continue;
    if (l.session_id !== entry.session_id || l.exercise_id !== entry.exercise_id) continue;
    if (compareLogs(l, probe) < 0) n++;
  }
  return n;
}

/**
 * Recount set_no inside the given sessions (all sessions if omitted).
 * Returns only the logs whose set_no changes. Does not re-split sessions.
 */
export function renumber(logs: readonly SessionLog[], sessionIds?: Iterable<string>): Assignment[] {
  const only = sessionIds ? new Set(sessionIds) : null;
  const counters = new Map<string, number>();
  const changes: Assignment[] = [];
  for (const l of liveSorted(logs)) {
    if (!l.session_id || (only && !only.has(l.session_id))) continue;
    const key = l.session_id + '\u0000' + l.exercise_id;
    const n = (counters.get(key) ?? 0) + 1;
    counters.set(key, n);
    if (l.set_no !== n) changes.push({ log_id: l.log_id, session_id: l.session_id, set_no: n });
  }
  return changes;
}

/**
 * Re-run session assignment for every non-deleted log at or after `fromTs`
 * (logs before it keep their session_id and act as context), then recount
 * set_no in every session involved. Used when a set arrives out of order.
 *
 * `logs` should include everything from at least `fromTs - 2 × windowHours`
 * so that sessions straddling `fromTs` are seen whole. Logs without a
 * session_id are always (re)assigned. Returns only what changed.
 */
export function recomputeRange(
  logs: readonly SessionLog[],
  fromTs: string | number,
  windowHours: number,
  makeId: SessionIdFn = (ms) => defaultSessionId(ms),
): Assignment[] {
  const from = toMs(fromTs);
  const windowMs = windowHours * HOUR_MS;
  const live = liveSorted(logs);

  const newSid = new Map<string, string>();
  const start = new Map<string, number>();
  const touched = new Set<string>();

  let prevSid: string | undefined;
  for (const l of live) {
    const t = toMs(l.logged_at_utc);
    let sid: string;
    if (t < from && l.session_id) {
      sid = l.session_id;
    } else {
      const prevStart = prevSid !== undefined ? start.get(prevSid) : undefined;
      sid = prevSid !== undefined && prevStart !== undefined && t - prevStart < windowMs ? prevSid : makeId(t);
      touched.add(sid);
      if (l.session_id) touched.add(l.session_id);
    }
    newSid.set(l.log_id, sid);
    if (!start.has(sid)) start.set(sid, t); // live is sorted, so first seen = earliest
    prevSid = sid;
  }

  const counters = new Map<string, number>();
  const changes: Assignment[] = [];
  for (const l of live) {
    const sid = newSid.get(l.log_id)!;
    if (!touched.has(sid)) continue;
    const key = sid + '\u0000' + l.exercise_id;
    const n = (counters.get(key) ?? 0) + 1;
    counters.set(key, n);
    if (sid !== l.session_id || n !== l.set_no) changes.push({ log_id: l.log_id, session_id: sid, set_no: n });
  }
  return changes;
}
