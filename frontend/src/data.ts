import defaultTree from '../../backend/defaultTree.json';
import { ApiError, api } from './api';
import { config, isConfigured } from './config';
import { kvDel, kvGet, kvSet } from './db';
import { createStore } from './store';
import type { Bootstrap, TreeNode } from './types';

export type Source = 'none' | 'demo' | 'cache' | 'network';

export interface AppData {
  boot: Bootstrap | null;
  /** Where `boot` came from. `demo` = default tree, no Sheet connected yet. */
  source: Source;
  loading: boolean;
  error: string | null;
  errorCode: string | null;
}

export const data = createStore<AppData>({ boot: null, source: 'none', loading: false, error: null, errorCode: null });

const CACHE_KEY = 'bootstrap';

export function demoBootstrap(): Bootstrap {
  return {
    tree: (defaultTree as Omit<TreeNode, 'archived'>[]).map((n) => ({ ...n, archived: false }) as TreeNode),
    treeVersion: 0,
    settings: { session_window_hours: 5, unit: 'kg', weight_step: 2.5, tree_version: 0 },
    currentSession: null,
    lastByExercise: {},
    serverTime: new Date().toISOString(),
  };
}

/** Show the cached tree at once, then refresh from the Sheet in the background. */
export async function loadInitial() {
  let cached: Bootstrap | undefined;
  try {
    cached = await kvGet<Bootstrap>(CACHE_KEY);
  } catch {
    // IndexedDB unavailable (private mode): carry on without the cache.
  }
  if (cached && isConfigured()) data.set((d) => ({ ...d, boot: cached!, source: 'cache' }));
  else if (!isConfigured()) data.set((d) => ({ ...d, boot: demoBootstrap(), source: 'demo' }));
  await refresh();
}

let inflight: Promise<void> | null = null;

export function refresh(): Promise<void> {
  if (!isConfigured()) {
    data.set((d) => ({ ...d, boot: d.boot ?? demoBootstrap(), source: d.boot && d.source !== 'demo' ? d.source : 'demo', loading: false }));
    return Promise.resolve();
  }
  if (inflight) return inflight;
  data.set((d) => ({ ...d, loading: true }));
  inflight = (async () => {
    try {
      const boot = await api.bootstrap();
      await kvSet(CACHE_KEY, boot).catch(() => undefined);
      data.set({ boot, source: 'network', loading: false, error: null, errorCode: null });
    } catch (err) {
      const e = err instanceof ApiError ? err : new ApiError('network', String(err));
      data.set((d) => ({ ...d, loading: false, error: e.message, errorCode: e.code }));
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** After the API URL or token changes: forget the old Sheet's cache and load again. */
export async function reconnect() {
  await kvDel(CACHE_KEY).catch(() => undefined);
  data.set({ boot: isConfigured(config.get()) ? null : demoBootstrap(), source: isConfigured() ? 'none' : 'demo', loading: false, error: null, errorCode: null });
  await refresh();
}
