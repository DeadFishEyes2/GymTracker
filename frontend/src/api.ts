import { config } from './config';
import type { Bootstrap, LogRow, TreeNode } from './types';

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 20_000;

async function request<T>(init: { method: 'GET'; params: Record<string, string> } | { method: 'POST'; body: Record<string, unknown> }): Promise<T> {
  const { apiUrl, token } = config.get();
  if (!apiUrl || !token) throw new ApiError('not_configured', 'Add the API URL and token in Settings.');

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    if (init.method === 'GET') {
      const q = new URLSearchParams({ ...init.params, token });
      res = await fetch(`${apiUrl}?${q}`, { signal: ctrl.signal, redirect: 'follow' });
    } else {
      // text/plain keeps this a "simple" request: Apps Script cannot answer a CORS preflight.
      res = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ ...init.body, token }),
        signal: ctrl.signal,
        redirect: 'follow',
      });
    }
  } catch (err) {
    throw new ApiError('network', ctrl.signal.aborted ? 'The Sheet took too long to answer.' : 'No connection to the Sheet.');
  } finally {
    clearTimeout(timer);
  }

  let data: { ok: boolean; error?: string; message?: string } & T;
  try {
    data = await res.json();
  } catch {
    throw new ApiError('bad_response', `Unexpected answer from the API (HTTP ${res.status}). Check the URL.`);
  }
  if (!data.ok) throw new ApiError(data.error || 'server_error', data.message || 'Request failed.');
  return data;
}

export interface LogInput {
  log_id: string;
  logged_at_utc: string;
  exercise_id: string;
  weight_kg: number;
  reps: number;
  backfill?: boolean;
}

export interface LogResult {
  ok: boolean;
  log_id: string;
  session_id?: string;
  set_no?: number;
  duplicate?: boolean;
  error?: string;
  message?: string;
}

export interface Assignment {
  log_id: string;
  session_id: string;
  set_no: number;
}

export const api = {
  bootstrap: () => request<Bootstrap>({ method: 'GET', params: { action: 'bootstrap' } }),
  history: (exercise_id: string, limit = 50) =>
    request<{ sets: LogRow[] }>({ method: 'GET', params: { action: 'history', exercise_id, limit: String(limit) } }),
  log: (l: LogInput) => request<LogResult & { changed: Assignment[] }>({ method: 'POST', body: { action: 'log', ...l } }),
  logBatch: (logs: LogInput[]) => request<{ results: LogResult[]; changed: Assignment[] }>({ method: 'POST', body: { action: 'logBatch', logs } }),
  editLog: (log_id: string, patch: { weight_kg?: number; reps?: number; exercise_id?: string }) =>
    request<{ log: LogRow; changed?: Assignment[] }>({ method: 'POST', body: { action: 'editLog', log_id, ...patch } }),
  saveTree: (baseVersion: number, nodes: TreeNode[]) =>
    request<{ treeVersion: number; tree: TreeNode[] }>({ method: 'POST', body: { action: 'saveTree', baseVersion, nodes } }),
  deleteLog: (log_id: string) => request<{ changed: Assignment[] }>({ method: 'POST', body: { action: 'deleteLog', log_id } }),
};
