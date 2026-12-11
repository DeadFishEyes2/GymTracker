/**
 * Sets logged on this device, and the outbox that syncs them to the Sheet.
 *
 * Every set is written to the phone first (IndexedDB) and to the Sheet second,
 * so a dead connection never loses data:
 *   1. "Log set" creates log_id + logged_at_utc, stores the set, updates the UI at once.
 *   2. The outbox sends pending work oldest first (logBatch for sets, editLog, deleteLog)
 *      and removes each item only after the server confirms it. Retries are safe because
 *      the server de-duplicates on log_id.
 *   3. Until then the session and set number are computed locally with the same shared
 *      module the server uses, and replaced by the server's answer.
 */
import { assignSession, HOUR_MS, renumber, setNumber } from '../../shared/session';
import { ApiError, api, type Assignment, type LogInput } from './api';
import { isConfigured } from './config';
import { data, refresh } from './data';
import { kvGet, kvSet } from './db';
import { createStore } from './store';
import type { Bootstrap, LastSet, LogRow } from './types';

export interface LocalSet {
  log_id: string;
  logged_at_utc: string;
  exercise_id: string;
  weight_kg: number;
  reps: number;
  session_id: string;
  set_no: number;
  /** pending = only on this phone; synced = confirmed by the Sheet; error = the Sheet refused it */
  state: 'pending' | 'synced' | 'error';
  error?: string;
  deleted?: boolean;
  /** When the server confirmed it (device clock), to survive a bootstrap fetched just before. */
  confirmedAt?: number;
}

type Op = { kind: 'log'; log_id: string } | { kind: 'edit'; log_id: string } | { kind: 'delete'; log_id: string };

export interface SetsState {
  sets: LocalSet[];
  outbox: Op[];
  syncing: boolean;
  lastError: string | null;
  /** First failure of the current failing streak (ms), for the "sync failing" banner. */
  failingSince: number | null;
}

export const setsStore = createStore<SetsState>({ sets: [], outbox: [], syncing: false, lastError: null, failingSince: null });

const SETS_KEY = 'sets';
const OUTBOX_KEY = 'outbox';
const BACKOFF_MS = [5_000, 15_000, 60_000];
const KEEP_HOURS = 30;

function windowHours(): number {
  return data.get().boot?.settings.session_window_hours ?? 5;
}

function uuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function update(fn: (s: SetsState) => SetsState) {
  setsStore.set(fn);
  const { sets, outbox } = setsStore.get();
  void kvSet(SETS_KEY, sets).catch(() => undefined);
  void kvSet(OUTBOX_KEY, outbox).catch(() => undefined);
}

/** Apply server (or local) re-numbering to the stored sets. */
function applyAssignments(sets: LocalSet[], changes: Assignment[]): LocalSet[] {
  if (!changes.length) return sets;
  const byId = new Map(changes.map((c) => [c.log_id, c]));
  return sets.map((s) => {
    const c = byId.get(s.log_id);
    return c ? { ...s, session_id: c.session_id, set_no: c.set_no } : s;
  });
}

function renumberLocal(sets: LocalSet[], sessionId: string): LocalSet[] {
  return applyAssignments(sets, renumber(sets, [sessionId]));
}

// ------------------------------------------------------------------ queries

export interface OpenSession {
  id: string;
  start: number;
  sets: LocalSet[];
}

/** The open session (newest set's session, if it started less than the window ago), oldest set first. */
export function openSession(state: SetsState = setsStore.get(), now = Date.now()): OpenSession | null {
  const live = state.sets.filter((s) => !s.deleted).sort((a, b) => Date.parse(a.logged_at_utc) - Date.parse(b.logged_at_utc));
  if (!live.length) return null;
  const id = live[live.length - 1].session_id;
  const sets = live.filter((s) => s.session_id === id);
  const start = Date.parse(sets[0].logged_at_utc);
  return now - start < windowHours() * HOUR_MS ? { id, start, sets } : null;
}

/**
 * "Last time": the sets of the most recent session before the open one. Usually from the
 * bootstrap; from this phone's own sets when a session closed after that bootstrap was fetched.
 */
export function lastTime(boot: Bootstrap, state: SetsState, exerciseId: string, openId: string | null): { session_id: string; sets: LastSet[] } | null {
  const fromBoot = boot.lastByExercise[exerciseId];
  const boot1 = fromBoot && fromBoot.sets.length && fromBoot.session_id !== openId ? fromBoot : null;

  const mine = state.sets
    .filter((s) => !s.deleted && s.exercise_id === exerciseId && s.session_id !== openId)
    .sort((a, b) => Date.parse(a.logged_at_utc) - Date.parse(b.logged_at_utc));
  if (mine.length) {
    const sid = mine[mine.length - 1].session_id;
    const sets = mine.filter((s) => s.session_id === sid);
    const newest = Date.parse(sets[sets.length - 1].logged_at_utc);
    const bootNewest = boot1 ? Date.parse(boot1.sets[boot1.sets.length - 1].logged_at_utc) : -Infinity;
    if (newest > bootNewest) return { session_id: sid, sets };
  }
  return boot1;
}

/** This exercise's sets in the open session, oldest first. */
export function sessionSets(open: OpenSession | null, exerciseId: string): LocalSet[] {
  return open ? open.sets.filter((s) => s.exercise_id === exerciseId) : [];
}

// ------------------------------------------------------------------ actions

/**
 * Log a set now, or at `atMs` (a set added afterwards to an earlier session; the Sheet
 * slots it into the right session and renumbers around it).
 */
export function addSet(exercise_id: string, weight_kg: number, reps: number, atMs?: number): LocalSet {
  const live = setsStore.get().sets.filter((s) => !s.deleted);
  // Keep milliseconds and never tie with another set: two quick taps must stay in order
  // (ties are ordered by the random log_id, which could make the newer set "Set 1").
  let now: number;
  if (atMs === undefined) {
    const newest = live.reduce((m, s) => Math.max(m, Date.parse(s.logged_at_utc)), 0);
    now = Math.max(Date.now(), newest + 1);
  } else {
    now = Math.min(atMs, Date.now());
    const taken = new Set(live.map((s) => Date.parse(s.logged_at_utc)));
    while (taken.has(now)) now++;
  }
  const iso = new Date(now).toISOString();
  weight_kg = Math.round(weight_kg * 100) / 100;
  const entry: LocalSet = {
    log_id: uuid(),
    logged_at_utc: iso,
    exercise_id,
    weight_kg,
    reps,
    session_id: assignSession(iso, live, windowHours()).session_id,
    set_no: 0,
    state: 'pending',
  };
  entry.set_no = setNumber(entry, live);
  update((s) => ({ ...s, sets: [...s.sets, entry], outbox: [...s.outbox, { kind: 'log', log_id: entry.log_id }] }));
  void sync();
  return entry;
}

/** Change weight/reps, and optionally move the set to another exercise. */
export function editSet(log_id: string, weight_kg: number, reps: number, exercise_id?: string) {
  update((s) => {
    const target = s.sets.find((x) => x.log_id === log_id);
    if (!target) return s;
    let sets = s.sets.map((x) =>
      x.log_id === log_id
        ? { ...x, weight_kg, reps, exercise_id: exercise_id ?? x.exercise_id, error: undefined, state: x.state === 'error' ? ('pending' as const) : x.state }
        : x,
    );
    if (exercise_id && exercise_id !== target.exercise_id) sets = renumberLocal(sets, target.session_id);
    const queuedLog = s.outbox.some((o) => o.kind === 'log' && o.log_id === log_id);
    // A set still waiting to be sent just goes with its new values; an error set gets another try.
    // While a sync is running its log may already be on the wire with the old values: follow up with an edit.
    let outbox = s.outbox;
    if (target.state === 'error') outbox = [...outbox, { kind: 'log', log_id }];
    else if ((!queuedLog || s.syncing) && !outbox.some((o) => o.kind === 'edit' && o.log_id === log_id)) outbox = [...outbox, { kind: 'edit', log_id }];
    return { ...s, sets, outbox };
  });
  void sync();
}

export function deleteSet(log_id: string) {
  update((s) => {
    const target = s.sets.find((x) => x.log_id === log_id);
    if (!target) return s;
    // Never sent = still queued and no sync running (a running sync may have it on the wire).
    const neverSent = target.state !== 'synced' && !s.syncing && s.outbox.some((o) => o.kind === 'log' && o.log_id === log_id);
    const outbox = s.outbox.filter((o) => o.log_id !== log_id);
    if (neverSent || target.state === 'error') {
      // The Sheet never saw it: forget it entirely.
      return { ...s, sets: renumberLocal(s.sets.filter((x) => x.log_id !== log_id), target.session_id), outbox };
    }
    const sets = renumberLocal(s.sets.map((x) => (x.log_id === log_id ? { ...x, deleted: true } : x)), target.session_id);
    return { ...s, sets, outbox: [...outbox, { kind: 'delete', log_id }] };
  });
  void sync();
}

// ------------------------------------------------------------------ server truth

/**
 * Bring a set from an earlier session (from the history list) into the store so it can be
 * edited or deleted like any other. It leaves again at the next bootstrap once nothing is queued.
 */
export function adoptSet(row: LogRow) {
  if (setsStore.get().sets.some((x) => x.log_id === row.log_id)) return;
  const entry: LocalSet = {
    log_id: row.log_id,
    logged_at_utc: row.logged_at_utc,
    exercise_id: row.exercise_id,
    weight_kg: row.weight_kg,
    reps: row.reps,
    session_id: row.session_id,
    set_no: row.set_no,
    state: 'synced',
  };
  update((s) => ({ ...s, sets: [...s.sets, entry] }));
}

/** Merge a fresh bootstrap: the server's open session is the truth, plus what is still on its way. */
export function mergeServer(boot: Bootstrap) {
  update((s) => {
    const queued = new Map(s.outbox.map((o) => [o.log_id, o.kind]));
    const serverTime = Date.parse(boot.serverTime);
    const server = boot.currentSession?.logs ?? [];
    const serverIds = new Set(server.map((l) => l.log_id));
    const local = new Map(s.sets.map((x) => [x.log_id, x]));

    const fromServer: LocalSet[] = server.map((l) => {
      const mine = local.get(l.log_id);
      const base: LocalSet = {
        log_id: l.log_id,
        logged_at_utc: l.logged_at_utc,
        exercise_id: l.exercise_id,
        weight_kg: l.weight_kg,
        reps: l.reps,
        session_id: l.session_id,
        set_no: l.set_no,
        state: 'synced',
      };
      // Local edits/deletes not yet sent win over the server copy.
      if (mine && (queued.get(l.log_id) === 'edit' || queued.get(l.log_id) === 'delete')) {
        return { ...base, exercise_id: mine.exercise_id, weight_kg: mine.weight_kg, reps: mine.reps, deleted: mine.deleted, set_no: mine.set_no };
      }
      return base;
    });

    const keepLocal = s.sets.filter(
      (x) =>
        !serverIds.has(x.log_id) &&
        (queued.has(x.log_id) || x.state === 'error' || (x.state === 'synced' && (x.confirmedAt ?? 0) > serverTime - 10_000)),
    );
    return { ...s, sets: [...fromServer, ...keepLocal] };
  });
}

// ------------------------------------------------------------------ sync

let retryTimer: ReturnType<typeof setTimeout> | null = null;
let failures = 0;

function scheduleRetry() {
  if (retryTimer) clearTimeout(retryTimer);
  const delay = BACKOFF_MS[Math.min(failures - 1, BACKOFF_MS.length - 1)];
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void sync();
  }, delay);
}

const PERMANENT = new Set(['invalid', 'not_found']);

export async function sync(): Promise<void> {
  const st = setsStore.get();
  if (st.syncing || !st.outbox.length || !isConfigured()) return;
  setsStore.set((s) => ({ ...s, syncing: true }));
  // Edits, deletes and sets added to earlier sessions change "Last time": reload it afterwards.
  let needRefresh = false;
  try {
    while (setsStore.get().outbox.length) {
      const { outbox, sets } = setsStore.get();
      const op = outbox[0];

      if (op.kind === 'log') {
        // Send every queued set at the front of the outbox in one batch.
        const ids: string[] = [];
        for (const o of outbox) {
          if (o.kind !== 'log' || ids.length >= 50) break;
          ids.push(o.log_id);
        }
        const payload: LogInput[] = [];
        for (const id of ids) {
          const x = sets.find((y) => y.log_id === id);
          if (!x) continue;
          const old = Date.now() - Date.parse(x.logged_at_utc) > 6.5 * 24 * HOUR_MS;
          payload.push({ log_id: x.log_id, logged_at_utc: x.logged_at_utc, exercise_id: x.exercise_id, weight_kg: x.weight_kg, reps: x.reps, ...(old ? { backfill: true } : {}) });
        }
        const res = payload.length ? await api.logBatch(payload) : { results: [], changed: [] };
        if (payload.some((p) => Date.now() - Date.parse(p.logged_at_utc) > 15 * 60_000)) needRefresh = true;
        const byId = new Map(res.results.map((r) => [r.log_id, r]));
        const sent = new Set(ids);
        update((s) => {
          let next = s.sets.map((x) => {
            const r = byId.get(x.log_id);
            if (!r) return x;
            if (r.ok) return { ...x, state: 'synced' as const, error: undefined, session_id: r.session_id!, set_no: r.set_no!, confirmedAt: Date.now() };
            return { ...x, state: 'error' as const, error: r.message || r.error };
          });
          next = applyAssignments(next, res.changed);
          return { ...s, sets: next, outbox: s.outbox.filter((o) => !(o.kind === 'log' && sent.has(o.log_id))) };
        });
        continue;
      }

      try {
        if (op.kind === 'edit') {
          const x = sets.find((y) => y.log_id === op.log_id);
          const r = x ? await api.editLog(op.log_id, { weight_kg: x.weight_kg, reps: x.reps, exercise_id: x.exercise_id }) : null;
          update((s) => ({ ...s, sets: applyAssignments(s.sets, r?.changed ?? []), outbox: s.outbox.filter((o) => o !== op) }));
          needRefresh = true;
        } else {
          const r = await api.deleteLog(op.log_id);
          update((s) => ({ ...s, sets: applyAssignments(s.sets, r.changed), outbox: s.outbox.filter((o) => o !== op) }));
          needRefresh = true;
        }
      } catch (err) {
        if (err instanceof ApiError && PERMANENT.has(err.code)) {
          // The Sheet will never accept this one (e.g. the row was removed by hand): drop it.
          update((s) => ({ ...s, outbox: s.outbox.filter((o) => o !== op) }));
          continue;
        }
        throw err;
      }
    }
    failures = 0;
    setsStore.set((s) => ({ ...s, syncing: false, lastError: null, failingSince: null }));
    if (needRefresh) void refresh();
  } catch (err) {
    failures++;
    const msg = err instanceof ApiError ? err.message : String(err);
    setsStore.set((s) => ({ ...s, syncing: false, lastError: msg, failingSince: s.failingSince ?? Date.now() }));
    scheduleRetry();
  }
}

/** Load saved sets/outbox, keep the bootstrap merged in, and sync on every sensible trigger. */
export async function initSets() {
  try {
    const [sets, outbox] = await Promise.all([kvGet<LocalSet[]>(SETS_KEY), kvGet<Op[]>(OUTBOX_KEY)]);
    const cutoff = Date.now() - KEEP_HOURS * HOUR_MS;
    const keep = (sets ?? []).filter((x) => Date.parse(x.logged_at_utc) > cutoff || (outbox ?? []).some((o) => o.log_id === x.log_id));
    setsStore.set((s) => ({ ...s, sets: keep, outbox: outbox ?? [] }));
  } catch {
    // no IndexedDB: work in memory
  }

  let lastBoot: Bootstrap | null = null;
  const onData = () => {
    const d = data.get();
    if (d.source === 'network' && d.boot && d.boot !== lastBoot) {
      lastBoot = d.boot;
      mergeServer(d.boot);
    }
  };
  data.subscribe(onData);
  onData();

  addEventListener('online', () => void sync());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void sync();
  });
  setInterval(() => {
    if (setsStore.get().outbox.length && !retryTimer) void sync();
  }, 30_000);
  void sync();
}

export const pendingCount = (s: SetsState = setsStore.get()) => s.sets.filter((x) => x.state === 'pending').length;
