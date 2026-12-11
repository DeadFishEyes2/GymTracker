import { Fragment } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { ButtonGrid, ChevronLeft, GearIcon, HomeIcon, Screen } from './components';
import { ACCENTS, config, isConfigured, saveConfig } from './config';
import { addMissingDefaults, type AppData, missingDefaults, reconnect, refresh } from './data';
import { navigate } from './route';
import { openSession, pendingCount, setsStore, sync } from './sets';
import { useStore } from './store';
import { ancestors, childrenOf, type TreeIndex } from './tree';
import type { Viewport } from './viewport';

function localTime(ms: number) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Bucharest', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
}

const SYNC_WARN_MS = 2 * 60_000;

/** Re-render every `ms` (clock-dependent text such as "session open" or "sync failing"). */
function useTick(ms: number) {
  const [, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

function StatusBanner({ d }: { d: AppData }) {
  const st = useStore(setsStore);
  const n = pendingCount(st);
  if (n && st.failingSince && Date.now() - st.failingSince > SYNC_WARN_MS)
    return (
      <div class="banner error" data-testid="sync-banner">
        {n} {n === 1 ? 'set' : 'sets'} not in the Sheet yet: {st.lastError}
      </div>
    );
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
  useTick(60_000);
  const st = useStore(setsStore);
  const session = openSession(st);

  // "This session" chips: exercises already logged in the open session, most recent first.
  const chips: Array<{ id: string; label: string }> = [];
  if (session) {
    const seen = new Set<string>();
    for (const l of [...session.sets].reverse()) {
      if (seen.has(l.exercise_id) || !ix.byId.has(l.exercise_id)) continue;
      seen.add(l.exercise_id);
      chips.push({ id: l.exercise_id, label: ix.byId.get(l.exercise_id)!.label });
    }
  }

  const n = session?.sets.length ?? 0;
  const status = session
    ? vp.compact
      ? `${localTime(session.start)} · ${n} ${n === 1 ? 'set' : 'sets'}`
      : `Session started ${localTime(session.start)} · ${n} ${n === 1 ? 'set' : 'sets'}`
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
  const st = useStore(setsStore);
  const pending = pendingCount(st);
  const missing = d.boot && d.source === 'network' ? missingDefaults(d.boot) : [];
  const missingEx = missing.filter((n) => n.kind === 'exercise').length;
  const [libMsg, setLibMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [libBusy, setLibBusy] = useState(false);

  async function addLibrary() {
    setLibBusy(true);
    setLibMsg(null);
    try {
      const n = await addMissingDefaults();
      setLibMsg({ ok: true, text: `Added ${n} buttons.` });
    } catch (err) {
      setLibMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
    setLibBusy(false);
  }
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

        {(missingEx > 0 || libMsg) && (
          <section>
            <h2>Exercises</h2>
            {missingEx > 0 && (
              <>
                <p class="muted" data-testid="library-status">
                  {missingEx} new {missingEx === 1 ? 'exercise' : 'exercises'} in the app's list that your Sheet doesn't have yet. Your own buttons and logged sets stay as they are.
                </p>
                <button type="button" class="bar-btn wide primary" disabled={libBusy} onClick={() => void addLibrary()} data-testid="library-add">
                  {libBusy ? 'Adding…' : `Add ${missingEx} ${missingEx === 1 ? 'exercise' : 'exercises'}`}
                </button>
              </>
            )}
            {libMsg && (
              <p class={`note ${libMsg.ok ? 'ok' : ''}`} data-testid="library-msg">
                {libMsg.text}
              </p>
            )}
          </section>
        )}

        <section>
          <h2>Sync</h2>
          <p class={`note ${pending ? '' : 'ok'}`} data-testid="sync-status">
            {st.syncing ? 'Syncing…' : pending ? `${pending} ${pending === 1 ? 'set' : 'sets'} saved on this phone, not in the Sheet yet.` : 'All sets are in the Sheet.'}
          </p>
          {st.lastError && pending > 0 && <p class="muted small">Last try: {st.lastError}</p>}
          {pending > 0 && (
            <button type="button" class="bar-btn wide" disabled={st.syncing || !isConfigured(cfg)} onClick={() => void sync()} data-testid="sync-now">
              Sync now
            </button>
          )}
        </section>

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
