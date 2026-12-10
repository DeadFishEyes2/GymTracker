import { Fragment } from 'preact';
import { useState } from 'preact/hooks';
import { ButtonGrid, ChevronLeft, GearIcon, HomeIcon, Screen } from './components';
import { ACCENTS, config, isConfigured, saveConfig } from './config';
import { type AppData, reconnect, refresh } from './data';
import { navigate } from './route';
import { useStore } from './store';
import { ancestors, childrenOf, type TreeIndex } from './tree';
import type { Bootstrap, CurrentSession } from './types';
import type { Viewport } from './viewport';

const HOUR_MS = 3_600_000;

function openSession(boot: Bootstrap): CurrentSession | null {
  const s = boot.currentSession;
  if (!s) return null;
  return Date.now() - Date.parse(s.start) < boot.settings.session_window_hours * HOUR_MS ? s : null;
}

function localTime(iso: string) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Bucharest', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
}

function StatusBanner({ d }: { d: AppData }) {
  if (d.source === 'demo') return <div class="banner" data-testid="banner">Demo buttons. Connect your Sheet in Settings.</div>;
  if (d.error && d.errorCode === 'network') return <div class="banner" data-testid="banner">Offline: showing saved buttons.</div>;
  if (d.error) return <div class="banner error" data-testid="banner">{d.error}</div>;
  return null;
}

function SettingsButton() {
  return (
    <button type="button" class="bar-btn icon-btn" aria-label="Settings" onClick={() => navigate({ name: 'settings' })}>
      <GearIcon />
    </button>
  );
}

// ---------------------------------------------------------------- Home

export function HomeScreen({ d, ix, vp }: { d: AppData; ix: TreeIndex; vp: Viewport }) {
  const boot = d.boot!;
  const session = openSession(boot);

  // "This session" chips: exercises already logged in the open session, most recent first.
  const chips: Array<{ id: string; label: string }> = [];
  if (session) {
    const seen = new Set<string>();
    for (const l of [...session.logs].reverse()) {
      if (seen.has(l.exercise_id)) continue;
      seen.add(l.exercise_id);
      chips.push({ id: l.exercise_id, label: ix.byId.get(l.exercise_id)?.label ?? l.exercise_name });
    }
  }

  const status = session
    ? vp.compact
      ? `${localTime(session.start)} · ${session.sets} sets`
      : `Session started ${localTime(session.start)} · ${session.sets} sets`
    : 'No session open';

  return (
    <Screen
      name="home"
      top={
        <>
          {!vp.compact && <h1 class="app-title">Workout</h1>}
          <StatusBanner d={d} />
          {chips.length > 0 && (
            <div class="chips" aria-label="This session" data-testid="session-chips">
              {chips.map((c) => (
                <button type="button" class="chip" key={c.id} onClick={() => navigate({ name: 'ex', id: c.id })}>
                  {c.label}
                </button>
              ))}
            </div>
          )}
        </>
      }
      bottom={
        <>
          <div class={`status ${session ? 'live' : ''}`} data-testid="session-status">
            {status}
          </div>
          <SettingsButton />
        </>
      }
    >
      <ButtonGrid nodes={childrenOf(ix)} />
    </Screen>
  );
}

// ---------------------------------------------------------------- Category

export function CategoryScreen({ id, ix, vp }: { id: string; ix: TreeIndex; vp: Viewport }) {
  const node = ix.byId.get(id)!;
  const trail = ancestors(ix, id);
  const parent = trail[trail.length - 1];
  const back = () => navigate(parent ? { name: 'cat', id: parent.node_id } : { name: 'home' });

  return (
    <Screen
      name="category"
      top={
        vp.compact ? (
          <div class="title" data-testid="title">
            {node.label}
          </div>
        ) : (
          <nav class="crumbs" aria-label="Breadcrumb">
            <a href="#/">Home</a>
            {trail.map((a) => (
              <Fragment key={a.node_id}>
                <span class="sep">›</span>
                <a href={`#/c/${encodeURIComponent(a.node_id)}`}>{a.label}</a>
              </Fragment>
            ))}
            <span class="sep">›</span>
            <span class="here">{node.label}</span>
          </nav>
        )
      }
      bottom={<BackBar label={parent?.label ?? 'Home'} onBack={back} showHome={!!parent} />}
    >
      <ButtonGrid nodes={childrenOf(ix, id)} />
    </Screen>
  );
}

function BackBar({ label, onBack, showHome }: { label: string; onBack: () => void; showHome: boolean }) {
  return (
    <>
      <button type="button" class="bar-btn back-btn" onClick={onBack} data-testid="back">
        <ChevronLeft />
        <span class="ell">{label}</span>
      </button>
      {showHome && (
        <button type="button" class="bar-btn icon-btn" aria-label="Home" onClick={() => navigate({ name: 'home' })}>
          <HomeIcon />
        </button>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Log (milestone 4 fills this in)

export function LogScreen({ id, boot, ix, vp }: { id: string; boot: Bootstrap; ix: TreeIndex; vp: Viewport }) {
  const node = ix.byId.get(id)!;
  const trail = ancestors(ix, id);
  const parent = trail[trail.length - 1];
  const last = boot.lastByExercise[id];
  const lastLine = last?.sets.length ? last.sets.map((s) => `${fmtKg(s.weight_kg)}×${s.reps}`).join(', ') : null;

  return (
    <Screen
      name="log"
      top={
        <>
          <h1 class="ex-name" data-testid="exercise-name">
            {node.label}
          </h1>
          {!vp.compact && trail.length > 0 && <div class="path">{trail.map((a) => a.label).join(' › ')}</div>}
        </>
      }
      bottom={<BackBar label={parent?.label ?? 'Home'} onBack={() => navigate(parent ? { name: 'cat', id: parent.node_id } : { name: 'home' })} showHome={!!parent} />}
    >
      <div class="log-placeholder">
        <p class="last" data-testid="last-time">
          {lastLine ? `Last: ${lastLine}` : 'No previous sets.'}
        </p>
        <p class="muted">Weight/reps steppers and the Log set button arrive in milestone 4.</p>
      </div>
    </Screen>
  );
}

export function fmtKg(kg: number) {
  return Number.isInteger(kg) ? String(kg) : String(Math.round(kg * 100) / 100);
}

// ---------------------------------------------------------------- Loading / error

export function LoadingScreen({ d }: { d: AppData }) {
  return (
    <Screen name="loading" bottom={<SettingsButton />}>
      <div class="center">
        {d.error ? (
          <>
            <p class="error-text" data-testid="load-error">
              {d.error}
            </p>
            <button type="button" class="bar-btn wide" onClick={() => refresh()}>
              Try again
            </button>
          </>
        ) : (
          <p class="muted">Loading your buttons…</p>
        )}
      </div>
    </Screen>
  );
}

// ---------------------------------------------------------------- Settings

export function SettingsScreen({ d }: { d: AppData }) {
  const cfg = useStore(config);
  const [apiUrl, setApiUrl] = useState(cfg.apiUrl);
  const [token, setToken] = useState(cfg.token);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function connect(e: Event) {
    e.preventDefault();
    let url = apiUrl.trim();
    // A bare deployment id (AKfycb…) is accepted and expanded to the web app URL.
    if (/^AKfy[\w-]{20,}$/.test(url)) {
      url = `https://script.google.com/macros/s/${url}/exec`;
      setApiUrl(url);
    }
    if (url && !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1|192\.168\.)/.test(url)) {
      setMsg({ ok: false, text: 'The API URL must start with https://' });
      return;
    }
    saveConfig({ apiUrl: url, token: token.trim() });
    setBusy(true);
    setMsg(null);
    await reconnect();
    setBusy(false);
  }

  const s = d.boot?.settings;
  const status = busy
    ? 'Connecting…'
    : msg
      ? msg.text
      : !isConfigured(cfg)
        ? 'Not connected: the app is showing the default demo buttons.'
        : d.error
          ? `Problem: ${d.error}`
          : d.source === 'network'
            ? `Connected. ${d.boot?.tree.length ?? 0} buttons loaded.`
            : 'Saved.';
  const statusOk = !busy && !msg && isConfigured(cfg) && !d.error && d.source === 'network';

  return (
    <Screen
      name="settings"
      top={<h1 class="app-title">Settings</h1>}
      bottom={<BackBar label="Home" onBack={() => navigate({ name: 'home' })} showHome={false} />}
    >
      <div class="scroll settings">
        <form onSubmit={connect} class="form">
          <label>
            API URL
            <input type="url" inputMode="url" autoComplete="off" spellcheck={false} placeholder="https://script.google.com/macros/s/…/exec" value={apiUrl} onInput={(e) => setApiUrl((e.target as HTMLInputElement).value)} />
          </label>
          <label>
            Token
            <input type="password" autoComplete="off" spellcheck={false} value={token} onInput={(e) => setToken((e.target as HTMLInputElement).value)} />
          </label>
          <button type="submit" class="bar-btn wide primary" disabled={busy}>
            Save and connect
          </button>
          <p class={`note ${statusOk ? 'ok' : ''}`} data-testid="connect-status">
            {status}
          </p>
        </form>

        {s && (
          <section>
            <h2>From the Sheet</h2>
            <p class="muted">
              Unit {s.unit} · weight step {s.weight_step} kg · session window {s.session_window_hours} h
            </p>
          </section>
        )}

        <section>
          <h2>Accent colour</h2>
          <div class="swatches">
            {ACCENTS.map((a) => (
              <button
                type="button"
                key={a.id}
                class="swatch"
                style={{ background: a.color }}
                aria-label={a.name}
                aria-pressed={cfg.accent === a.id}
                onClick={() => saveConfig({ accent: a.id })}
              />
            ))}
          </div>
        </section>

        <section>
          <h2>Cover screen</h2>
          <label class="toggle">
            <input type="checkbox" checked={cfg.showViewport} onChange={(e) => saveConfig({ showViewport: (e.target as HTMLInputElement).checked })} />
            Show viewport
          </label>
          <p class="muted">Prints the window size in CSS pixels and outlines the camera cutout zone.</p>
        </section>

        <p class="muted small">Build {__BUILD_ID__}</p>
      </div>
    </Screen>
  );
}
