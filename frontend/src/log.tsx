import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ChevronLeft, ChevronRight, ClockIcon, CloseIcon, MinusIcon, PlusIcon, Screen, TrashIcon } from './components';
import { Keypad } from './keypad';
import { navigate } from './route';
import { addSet, deleteSet, editSet, lastTime, type LocalSet, openSession, sessionSets, setsStore } from './sets';
import { useStore } from './store';
import { showToast } from './toast';
import { ancestors, type TreeIndex } from './tree';
import type { Bootstrap } from './types';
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

function SetRow({ s, active, onTap }: { s: LocalSet; active: boolean; onTap: () => void }) {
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

// ------------------------------------------------------------------ the screen

export function LogScreen({ id, boot, ix, vp }: { id: string; boot: Bootstrap; ix: TreeIndex; vp: Viewport }) {
  const node = ix.byId.get(id)!;
  const trail = ancestors(ix, id);
  const parent = trail[trail.length - 1];
  const st = useStore(setsStore);
  const open = openSession(st);
  const today = sessionSets(open, id);
  const last = lastTime(boot, st, id, open?.id ?? null);
  const step = boot.settings.weight_step || 2.5;

  // Pre-fill: this session's last set, else last time's first set, else 0 kg × 10.
  const prefill: Draft = today.length
    ? { w: today[today.length - 1].weight_kg, r: today[today.length - 1].reps }
    : last
      ? { w: last.sets[0].weight_kg, r: last.sets[0].reps }
      : { w: 0, r: 10 };

  const [draft, setDraftState] = useState<Draft | null>(() => loadDraft(id));
  const [editing, setEditing] = useState<{ log_id: string; w: number; r: number } | null>(null);
  const [pad, setPad] = useState<'weight' | 'reps' | null>(null);
  const [showList, setShowList] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);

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
    const s = addSet(id, cur.w, cur.r);
    navigator.vibrate?.(30);
    saveDraft(id, cur);
    setDraftState(cur);
    showToast(`Set ${s.set_no} logged`, { label: 'Undo', run: () => deleteSet(s.log_id) });
  }

  function startEdit(s: LocalSet) {
    setShowList(false);
    setConfirmDel(false);
    setEditing({ log_id: s.log_id, w: s.weight_kg, r: s.reps });
  }

  function saveEdit() {
    if (!editing) return;
    editSet(editing.log_id, editing.w, editing.r);
    showToast(editedSet ? `Set ${editedSet.set_no} updated` : 'Set updated');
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

  // Compact: the list of this session's sets is its own full screen.
  if (showList && vp.compact) {
    return (
      <Screen
        name="log-list"
        top={<div class="title">{node.label} · this session</div>}
        bottom={
          <button type="button" class="bar-btn back-btn" onClick={() => setShowList(false)} data-testid="list-close">
            <ChevronLeft />
            <span class="ell">Back</span>
          </button>
        }
      >
        <div class="set-list scroll" data-testid="set-list">
          {today.map((s) => (
            <SetRow key={s.log_id} s={s} active={false} onTap={() => startEdit(s)} />
          ))}
          {!today.length && <p class="empty">No sets yet.</p>}
        </div>
      </Screen>
    );
  }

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
              {vp.compact && today.length > 0 && !editing && (
                <button type="button" class="badge" onClick={() => setShowList(true)} data-testid="today-badge">
                  {today.length} {today.length === 1 ? 'set' : 'sets'}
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
            {confirmDel ? 'Tap the bin again to delete' : `Editing set ${editedSet?.set_no ?? ''}`}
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
            <div class="set-list scroll" data-testid="set-list">
              {[...today].reverse().map((s) => (
                <SetRow key={s.log_id} s={s} active={editing?.log_id === s.log_id} onTap={() => startEdit(s)} />
              ))}
              {!today.length && <p class="muted small">No sets yet. Tap a set to change or delete it.</p>}
            </div>
          </section>
        )}
      </Screen>
      {pad && (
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
