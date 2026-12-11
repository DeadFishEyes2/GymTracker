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
    apiVersion: 2,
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

/**
 * Buttons from the app's built-in list that the Sheet does not have yet (the list grows with
 * new app versions; the Sheet keeps the tree it was set up with). Skipped: anything already
 * there by id (even if renamed or archived), anything whose name clashes with a button at the
 * same level, and anything whose category would be missing.
 */
export function missingDefaults(boot: Bootstrap): TreeNode[] {
  const have = new Map(boot.tree.map((n) => [n.node_id, n]));
  const labels = new Set(boot.tree.filter((n) => !n.archived).map((n) => n.parent_id + '\u0000' + n.label.toLowerCase()));
  const out: TreeNode[] = [];
  const adding = new Set<string>();
  // Parents come before their children in the list, so one pass is enough.
  for (const d of defaultTree as Omit<TreeNode, 'archived'>[]) {
    if (have.has(d.node_id)) continue;
    const parentOk = !d.parent_id || (have.has(d.parent_id) && have.get(d.parent_id)!.kind === 'category') || adding.has(d.parent_id);
    if (!parentOk || labels.has(d.parent_id + '\u0000' + d.label.toLowerCase())) continue;
    out.push({ ...d, archived: false });
    adding.add(d.node_id);
  }
  return out;
}

/** Add the missing built-in buttons to the Sheet, then reload the tree. */
export async function addMissingDefaults(): Promise<number> {
  const boot = data.get().boot;
  if (!boot || data.get().source !== 'network') throw new ApiError('network', 'Connect to the Sheet first.');
  const nodes = missingDefaults(boot);
  if (!nodes.length) return 0;
  try {
    await api.saveTree(boot.treeVersion, nodes);
  } finally {
    await refresh();
  }
  return nodes.length;
}
