import { createStore } from './store';

/** Device-local settings, kept in localStorage (never sent anywhere but the API). */
export interface Config {
  apiUrl: string;
  token: string;
  showViewport: boolean;
}

const KEY = 'wl.config';
const DEFAULTS: Config = { apiUrl: '', token: '', showViewport: false };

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
