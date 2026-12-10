import { createStore } from './store';

export type AccentId = 'amber' | 'teal' | 'violet' | 'lime';

/** Keep the colours in sync with html[data-accent] in styles.css. */
export const ACCENTS: Array<{ id: AccentId; name: string; color: string }> = [
  { id: 'amber', name: 'Amber', color: '#f2a65a' },
  { id: 'teal', name: 'Teal', color: '#5fcfc0' },
  { id: 'violet', name: 'Violet', color: '#b5a0f8' },
  { id: 'lime', name: 'Lime', color: '#b9de6e' },
];

/** Device-local settings, kept in localStorage (never sent anywhere but the API). */
export interface Config {
  apiUrl: string;
  token: string;
  showViewport: boolean;
  accent: AccentId;
}

const KEY = 'wl.config';
const DEFAULTS: Config = { apiUrl: '', token: '', showViewport: false, accent: 'amber' };

function load(): Config {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

export const config = createStore<Config>(load());

export function saveConfig(patch: Partial<Config>) {
  const next = { ...config.get(), ...patch };
  localStorage.setItem(KEY, JSON.stringify(next));
  config.set(next);
}

export const isConfigured = (c: Config = config.get()) => !!(c.apiUrl && c.token);

/** Sets html[data-accent] now and whenever the choice changes. */
export function applyAccent() {
  const set = (c: Config) => {
    if (c.accent === 'amber') delete document.documentElement.dataset.accent;
    else document.documentElement.dataset.accent = c.accent;
  };
  set(config.get());
  config.subscribe(set);
}
