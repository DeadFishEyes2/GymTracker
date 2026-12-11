import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ButtonGrid, ChevronLeft, ChevronRight, ClockIcon, CloseIcon, MinusIcon, PlusIcon, Screen, TrashIcon } from './components';
import { ApiError, api } from './api';
import { isConfigured } from './config';
import { Keypad, fmtMinutes } from './keypad';
import { navigate } from './route';
import { addSet, adoptSet, deleteSet, editSet, lastTime, type LocalSet, openSession, sessionSets, setsStore } from './sets';
import { useStore } from './store';
import { showToast } from './toast';
import { ancestors, childrenOf, type TreeIndex } from './tree';
import type { Bootstrap, LogRow } from './types';
import type { Viewport } from './viewport';

export function fmtKg(kg: number) {
  return Number.isInteger(kg) ? String(kg) : String(Math.round(kg * 100) / 100);
}

const WEIGHT = { min: 0, max: 500 };
const REPS = { min: 1, max: 100 };
const clampW = (w: number) => Math.min(WEIGHT.max, Math.max(WEIGHT.min, Math.round(w * 100) / 100));
const clampR = (r: number) => Math.min(REPS.max, Math.max(REPS.min, Math.round(r)));

// ------------------------------------------------------------------ draft (survives fold/unfold reloads)

interface Draft {
  w: number;
  r: number;
}

const DRAFT_KEY = 'wl.draft';
const DRAFT_HOURS = 6;

function loadDraft(exerciseId: string): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
    if (d && d.exercise_id === exerciseId && Date.now() - d.at < DRAFT_HOURS * 3_600_000) return { w: d.w, r: d.r };
  } catch {
    // ignore a broken draft
  }
  return null;
}

function saveDraft(exerciseId: string, d: Draft) {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ exercise_id: exerciseId, w: d.w, r: d.r, at: Date.now() }));
  } catch {
    // storage full or blocked: the draft is a convenience only
  }
}

// ------------------------------------------------------------------ hold-to-repeat − / + buttons

function Stepper(props: { label: string; onStep: () => void; children: ComponentChildren }) {
  const t = useRef<{ delay?: ReturnType<typeof setTimeout>; rep?: ReturnType<typeof setInterval>; byPointer: boolean }>({ byPointer: false });
  const step = useRef(props.onStep);
  step.current = props.onStep;

  const stop = () => {
    clearTimeout(t.current.delay);
    clearInterval(t.current.rep);
  };
  useEffect(() => stop, []);

  return (
    <button
      type="button"
      class="step"
      aria-label={props.label}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        t.current.byPointer = true;
        step.current();
        stop();
        t.current.delay = setTimeout(() => {
          t.current.rep = setInterval(() => step.current(), 80);
        }, 400);
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      onClick={() => {
        // Pointer presses already stepped on pointerdown; this is for keyboard activation.
        if (t.current.byPointer) t.current.byPointer = false;
        else step.current();
      }}
    >
      {props.children}
    </button>
  );
}

function Field(props: { kind: 'weight' | 'reps'; value: number; unit: string; onStep: (dir: 1 | -1) => void; onOpen: () => void }) {
  const name = props.kind === 'weight' ? 'weight' : 'reps';
  return (
    <div class={`field field-${props.kind}`}>
      <Stepper label={`Less ${name}`} onStep={() => props.onStep(-1)}>
        <MinusIcon />
      </Stepper>
      <button type="button" class="value" onClick={props.onOpen} aria-label={`${props.kind === 'weight' ? 'Weight' : 'Reps'} ${fmtKg(props.value)} ${props.unit}, tap to type`} data-testid={`${props.kind}-value`}>
        <span class="num">{fmtKg(props.value)}</span>
        <span class="unit">{props.unit}</span>
      </button>
      <Stepper label={`More ${name}`} onStep={() => props.onStep(1)}>
        <PlusIcon size={28} />
      </Stepper>
    </div>
  );
}

type RowSet = Pick<LocalSet, 'log_id' | 'set_no' | 'weight_kg' | 'reps' | 'state' | 'error'>;

function SetRow({ s, active, onTap }: { s: RowSet; active: boolean; onTap: () => void }) {
  return (
    <button type="button" class={`set-row ${active ? 'active' : ''} ${s.state}`} onClick={onTap} data-testid="set-row" data-state={s.state}>
      <span class="set-no">Set {s.set_no}</span>
      <span class="set-val">
        {fmtKg(s.weight_kg)} kg × {s.reps}
      </span>
      {s.state === 'pending' && (
        <span class="set-flag" title="Saved on this phone, not in the Sheet yet" aria-label="Not synced yet">
          <ClockIcon />
        </span>
      )}
      {s.state === 'error' && <span class="set-err">{s.error || 'Refused'}</span>}
    </button>
  );
}

// ------------------------------------------------------------------ dates

const DAY_MS = 86_400_000;
const dayFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

function startOfDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** "Today", "Yesterday", or "Tue 8 Dec". */
function dayLabel(ms: number, now = Date.now()): string {
  const diff = Math.round((startOfDay(now) - startOfDay(ms)) / DAY_MS);
  return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : dayFmt.format(new Date(ms));
}

function clock(ms: number): string {
  const d = new Date(ms);
  return fmtMinutes(d.getHours() * 60 + d.getMinutes());
}

/** Sets can be added up to this many days back (the Sheet asks for a backfill flag beyond 7). */
const MAX_DAYS_BACK = 6;

// ------------------------------------------------------------------ history of one exercise

type History = { status: 'idle' | 'loading' | 'ok' | 'error'; rows: LogRow[]; error?: string };

/** Earlier sets of this exercise: the Sheet's history with this phone's unsent changes on top. */
function earlierSets(rows: LogRow[], local: LocalSet[], exerciseId: string, openIds: Set<string>) {
  const mine = new Map(local.map((x) => [x.log_id, x]));
  const out: Array<RowSet & { logged_at_utc: string; row?: LogRow }> = [];
  for (const r of rows) {
    if (openIds.has(r.log_id)) continue;
    const l = mine.get(r.log_id);
    if (l && (l.deleted || l.exercise_id !== exerciseId)) continue;
    out.push(l ? { ...l, row: r } : { ...r, state: 'synced', row: r });
  }
  const seen = new Set(rows.map((r) => r.log_id));
  for (const l of local) {
    if (l.exercise_id === exerciseId && !l.deleted && !seen.has(l.log_id) && !openIds.has(l.log_id)) out.push(l);
  }
  return out.sort((a, b) => Date.parse(b.logged_at_utc) - Date.parse(a.logged_at_utc));
}

// ------------------------------------------------------------------ the screen

type View = 'log' | 'sets' | 'days' | 'move';

interface Editing {
  log_id: string;
  w: number;
  r: number;
  /** Exercise the set will belong to after Save (differs from the screen's when moving). */
  ex: string;
}

export function LogScreen({ id, boot, ix, vp }: { id: string; boot: Bootstrap; ix: TreeIndex; vp: Viewport }) {
  const node = ix.byId.get(id)!;
  const trail = ancestors(ix, id);
  const parent = trail[trail.length - 1];
  const st = useStore(setsStore);
  const open = openSession(st);
  const today = sessionSets(open, id);
  const last = lastTime(boot, st, id, open?.id ?? null);
  const step = boot.settings.weight_step || 2.5;
  const canMove = (boot.apiVersion ?? 1) >= 2;

  // Pre-fill: this session's last set, else last time's first set, else 0 kg × 10.
  const prefill: Draft = today.length
    ? { w: today[today.length - 1].weight_kg, r: today[today.length - 1].reps }
    : last
      ? { w: last.sets[0].weight_kg, r: last.sets[0].reps }
      : { w: 0, r: 10 };

  const [draft, setDraftState] = useState<Draft | null>(() => loadDraft(id));
  const [editing, setEditing] = useState<Editing | null>(null);
  const [pad, setPad] = useState<'weight' | 'reps' | 'time' | null>(null);
  const [view, setView] = useState<View>('log');
  const [confirmDel, setConfirmDel] = useState(false);
  /** Adding sets to an earlier time instead of now (ms), or null. */
  const [at, setAt] = useState<number | null>(null);
  const [pickedDay, setPickedDay] = useState<number | null>(null);
  const [moveCat, setMoveCat] = useState<string>('');
  const [history, setHistory] = useState<History>({ status: 'idle', rows: [] });

  // The edited set disappeared (deleted elsewhere, session closed): leave edit mode.
  const editedSet = editing ? st.sets.find((s) => s.log_id === editing.log_id && !s.deleted) : null;
  useEffect(() => {
    if (editing && !editedSet) setEditing(null);
  }, [editing, editedSet]);

  useEffect(() => {
    if (!confirmDel) return;
    const t = setTimeout(() => setConfirmDel(false), 3000);
    return () => clearTimeout(t);
  }, [confirmDel]);

  // Load the Sheet's history whenever the sets list is opened.
  useEffect(() => {
    if (view !== 'sets') return;
    if (!isConfigured()) {
      setHistory({ status: 'ok', rows: [] });
      return;
    }
    let live = true;
    setHistory((h) => ({ ...h, status: 'loading' }));
    api
      .history(id, 60)
      .then((r) => live && setHistory({ status: 'ok', rows: r.sets }))
      .catch((err) => live && setHistory((h) => ({ ...h, status: 'error', error: err instanceof ApiError ? err.message : String(err) })));
    return () => {
      live = false;
    };
  }, [view, id]);

  const cur: Draft = editing ? { w: editing.w, r: editing.r } : (draft ?? prefill);

  function change(next: (d: Draft) => Draft) {
    if (editing) {
      setEditing((e) => (e ? { ...e, ...withWR(next({ w: e.w, r: e.r })) } : e));
    } else {
      setDraftState((d) => {
        const n = next(d ?? prefill);
        saveDraft(id, n);
        return n;
      });
    }
  }

  function logIt() {
    const s = addSet(id, cur.w, cur.r, at ?? undefined);
    navigator.vibrate?.(30);
    saveDraft(id, cur);
    setDraftState(cur);
    if (at !== null) {
      showToast(`Set added to ${dayLabel(at)} ${clock(at)}`, { label: 'Undo', run: () => deleteSet(s.log_id) });
      // The next one goes a minute later, so the sets keep their order.
      setAt(Math.min(at + 60_000, Date.now()));
    } else {
      showToast(`Set ${s.set_no} logged`, { label: 'Undo', run: () => deleteSet(s.log_id) });
    }
  }

  function startEdit(s: RowSet & { row?: LogRow }, exerciseId = id) {
    if (s.row) adoptSet(s.row);
    setView('log');
    setConfirmDel(false);
    setEditing({ log_id: s.log_id, w: s.weight_kg, r: s.reps, ex: exerciseId });
  }

  function saveEdit() {
    if (!editing) return;
    const moving = editing.ex !== id;
    editSet(editing.log_id, editing.w, editing.r, moving ? editing.ex : undefined);
    showToast(moving ? `Set moved to ${ix.byId.get(editing.ex)?.label ?? 'the other exercise'}` : editedSet ? `Set ${editedSet.set_no} updated` : 'Set updated');
    setEditing(null);
  }

  function del() {
    if (!editing) return;
    if (!confirmDel) return setConfirmDel(true);
    deleteSet(editing.log_id);
    showToast('Set deleted');
    setConfirmDel(false);
    setEditing(null);
  }

  const back = () => navigate(parent ? { name: 'cat', id: parent.node_id } : { name: 'home' });
  const lastLine = last ? `Last: ${last.sets.map((s) => `${fmtKg(s.weight_kg)}×${s.reps}`).join(', ')}` : 'No previous sets.';

  // ---------------------------------------------------------------- view: this exercise's sets
  if (view === 'sets') {
    const openIds = new Set(open?.sets.map((s) => s.log_id) ?? []);
    const earlier = earlierSets(history.rows, st.sets, id, openIds);
    const groups: Array<{ day: string; sets: typeof earlier }> = [];
    for (const s of earlier) {
      const day = dayLabel(Date.parse(s.logged_at_utc));
      if (groups.length && groups[groups.length - 1].day === day) groups[groups.length - 1].sets.push(s);
      else groups.push({ day, sets: [s] });
    }
    return (
      <Screen
        name="log-list"
        top={<div class="title">{node.label}</div>}
        bottom={
          <button type="button" class="bar-btn back-btn" onClick={() => setView('log')} data-testid="list-close">
            <ChevronLeft />
            <span class="ell">Back</span>
          </button>
        }
      >
        <div class="set-list scroll" data-testid="set-list">
          <button type="button" class="bar-btn wide" onClick={() => setView('days')} data-testid="add-earlier">
            <ClockIcon size={20} />
            Add a set at an earlier time
          </button>
          {today.length > 0 && <h2 class="list-h">This session</h2>}
          {today.map((s) => (
            <SetRow key={s.log_id} s={s} active={false} onTap={() => startEdit(s)} />
          ))}
          {groups.map((g) => (
            <div class="set-group" key={g.day} data-testid="history-day">
              <h2 class="list-h">{g.day}</h2>
              {g.sets.map((s) => (
                <SetRow key={s.log_id} s={s} active={false} onTap={() => startEdit(s)} />
              ))}
            </div>
          ))}
          {history.status === 'loading' && !groups.length && <p class="muted small">Loading earlier sets…</p>}
          {history.status === 'error' && <p class="muted small">Earlier sets need a connection: {history.error}</p>}
          {history.status === 'ok' && !groups.length && !today.length && <p class="muted small">No sets yet.</p>}
        </div>
      </Screen>
    );
  }

  // ---------------------------------------------------------------- view: which day (then the time keypad)
  if (view === 'days') {
    const now = Date.now();
    const days = Array.from({ length: MAX_DAYS_BACK + 1 }, (_, i) => startOfDay(now) - i * DAY_MS).map((ms) => startOfDay(ms + DAY_MS / 2));
    const nowMin = new Date(now).getHours() * 60 + new Date(now).getMinutes();
    return (
      <>
        <Screen
          name="log-days"
          top={<div class="title">{node.label} · add on</div>}
          bottom={
            <button type="button" class="bar-btn back-btn" onClick={() => setView('sets')} data-testid="days-cancel">
              <ChevronLeft />
              <span class="ell">Back</span>
            </button>
          }
        >
          <div class="set-list scroll">
            {days.map((d) => (
              <button
                type="button"
                key={d}
                class="set-row pick"
                onClick={() => {
                  setPickedDay(d);
                  setPad('time');
                }}
              >
                {dayLabel(d, now)}
              </button>
            ))}
          </div>
        </Screen>
        {pad === 'time' && pickedDay !== null && (
          <Keypad
            label={`Time · ${dayLabel(pickedDay)}`}
            unit=""
            time
            value={nowMin}
            decimals={false}
            wide={vp.compact}
            min={0}
            max={pickedDay === startOfDay(now) ? nowMin : 23 * 60 + 59}
            onCancel={() => setPad(null)}
            onDone={(min) => {
              setPad(null);
              setAt(Math.min(pickedDay + min * 60_000, Date.now()));
              setEditing(null);
              setView('log');
            }}
          />
        )}
      </>
    );
  }

  // ---------------------------------------------------------------- view: move the edited set to another exercise
  if (view === 'move' && editing) {
    const catNode = moveCat ? ix.byId.get(moveCat) : undefined;
    const up = () => {
      if (!catNode) return setView('log');
      setMoveCat(catNode.parent_id);
    };
    return (
      <Screen
        name="log-move"
        top={<div class="title">Move to · {catNode?.label ?? 'All exercises'}</div>}
        bottom={
          <>
            <button type="button" class="bar-btn back-btn" onClick={up} data-testid="move-up">
              <ChevronLeft />
              <span class="ell">{catNode ? (ix.byId.get(catNode.parent_id)?.label ?? 'All') : 'Cancel'}</span>
            </button>
            {catNode && (
              <button type="button" class="bar-btn icon-btn" aria-label="Cancel move" onClick={() => setView('log')}>
                <CloseIcon />
              </button>
            )}
          </>
        }
      >
        <ButtonGrid
          nodes={childrenOf(ix, moveCat || undefined).filter((n) => n.node_id !== id)}
          onTap={(n) => {
            if (n.kind === 'category') return setMoveCat(n.node_id);
            setEditing((e) => (e ? { ...e, ex: n.node_id } : e));
            setView('log');
          }}
        />
      </Screen>
    );
  }

  // ---------------------------------------------------------------- view: log (the main one)
  const moving = editing && editing.ex !== id ? ix.byId.get(editing.ex) : null;
  const editDay = editedSet && (!open || editedSet.session_id !== open.id) ? ` · ${dayLabel(Date.parse(editedSet.logged_at_utc))}` : '';

  return (
    <>
      <Screen
        name="log"
        top={
          <>
            <div class="log-head">
              <h1 class="ex-name" data-testid="exercise-name">
                {node.label}
              </h1>
              {editing ? (
                canMove && (
                  <button
                    type="button"
                    class="badge"
                    onClick={() => {
                      setMoveCat(parent?.node_id ?? '');
                      setView('move');
                    }}
                    data-testid="edit-move"
                  >
                    Move
                    <ChevronRight size={18} />
                  </button>
                )
              ) : (
                <button type="button" class="badge" onClick={() => setView('sets')} data-testid="today-badge">
                  {today.length ? `${today.length} ${today.length === 1 ? 'set' : 'sets'}` : 'History'}
                  <ChevronRight size={18} />
                </button>
              )}
            </div>
            {!vp.compact && trail.length > 0 && <div class="path">{trail.map((a) => a.label).join(' › ')}</div>}
          </>
        }
        bottom={
          editing ? (
            <>
              <button type="button" class="bar-btn icon-btn" aria-label="Cancel edit" onClick={() => setEditing(null)} data-testid="edit-cancel">
                <CloseIcon />
              </button>
              <button type="button" class={`bar-btn icon-btn danger ${confirmDel ? 'confirm' : ''}`} aria-label={confirmDel ? 'Tap again to delete' : 'Delete set'} onClick={del} data-testid="edit-delete">
                <TrashIcon />
              </button>
              <button type="button" class="bar-btn primary" onClick={saveEdit} data-testid="edit-save">
                Save
              </button>
            </>
          ) : at !== null ? (
            <>
              <button type="button" class="bar-btn icon-btn" aria-label="Back to logging now" onClick={() => setAt(null)} data-testid="at-cancel">
                <CloseIcon />
              </button>
              <button type="button" class="bar-btn primary log-btn" onClick={logIt} data-testid="log-set">
                <PlusIcon size={22} />
                <span class="ell">Log at {clock(at)}</span>
              </button>
            </>
          ) : (
            <>
              <button type="button" class="bar-btn icon-btn" aria-label={`Back to ${parent?.label ?? 'Home'}`} onClick={back} data-testid="back">
                <ChevronLeft />
              </button>
              <button type="button" class="bar-btn primary log-btn" onClick={logIt} data-testid="log-set">
                <PlusIcon size={22} />
                Log set
              </button>
            </>
          )
        }
      >
        {editing ? (
          <p class={`log-line editing ${confirmDel ? 'warn' : ''}`} data-testid="edit-line">
            {confirmDel ? 'Tap the bin again to delete' : moving ? `Set ${editedSet?.set_no ?? ''} → ${moving.label}` : `Editing set ${editedSet?.set_no ?? ''}${editDay}`}
          </p>
        ) : at !== null ? (
          <p class="log-line editing" data-testid="at-line">
            Adding to {dayLabel(at)} at {clock(at)}
          </p>
        ) : (
          <p class="log-line" data-testid="last-time">
            {lastLine}
          </p>
        )}
        <div class="fields">
          <Field kind="weight" value={cur.w} unit="kg" onStep={(dir) => change((d) => ({ ...d, w: clampW(d.w + dir * step) }))} onOpen={() => setPad('weight')} />
          <Field kind="reps" value={cur.r} unit="reps" onStep={(dir) => change((d) => ({ ...d, r: clampR(d.r + dir) }))} onOpen={() => setPad('reps')} />
        </div>
        {!vp.compact && (
          <section class="today" aria-label="This session">
            <h2>This session</h2>
            <div class="set-list scroll" data-testid="today-list">
              {[...today].reverse().map((s) => (
                <SetRow key={s.log_id} s={s} active={editing?.log_id === s.log_id} onTap={() => startEdit(s)} />
              ))}
              {!today.length && <p class="muted small">No sets yet. Tap a set to change, move or delete it.</p>}
            </div>
          </section>
        )}
      </Screen>
      {(pad === 'weight' || pad === 'reps') && (
        <Keypad
          label={pad === 'weight' ? 'Weight' : 'Reps'}
          unit={pad === 'weight' ? 'kg' : 'reps'}
          value={pad === 'weight' ? cur.w : cur.r}
          decimals={pad === 'weight'}
          wide={vp.compact}
          min={pad === 'weight' ? WEIGHT.min : REPS.min}
          max={pad === 'weight' ? WEIGHT.max : REPS.max}
          onCancel={() => setPad(null)}
          onDone={(v) => {
            const which = pad;
            setPad(null);
            if (which === 'reps' && !Number.isInteger(v)) return;
            change((d) => (which === 'weight' ? { ...d, w: clampW(v) } : { ...d, r: clampR(v) }));
          }}
        />
      )}
    </>
  );
}

function withWR(d: Draft) {
  return { w: d.w, r: d.r };
}
