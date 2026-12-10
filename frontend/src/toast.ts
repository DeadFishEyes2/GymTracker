import { createStore } from './store';

export interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}

export const toastStore = createStore<Toast | null>(null);

let seq = 0;
let timer: ReturnType<typeof setTimeout> | null = null;

/** Show a toast for `ms` (default 5 s). A new toast replaces the current one. */
export function showToast(text: string, action?: Toast['action'], ms = 5000) {
  if (timer) clearTimeout(timer);
  const id = ++seq;
  toastStore.set({ id, text, action });
  timer = setTimeout(() => {
    if (toastStore.get()?.id === id) toastStore.set(null);
  }, ms);
}

export function hideToast() {
  if (timer) clearTimeout(timer);
  toastStore.set(null);
}
