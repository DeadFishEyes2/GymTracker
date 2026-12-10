import { useEffect, useRef, useState } from 'preact/hooks';
import { CheckIcon, CloseIcon } from './components';

/**
 * The app's own numpad. Tapping a weight or reps box opens this instead of the
 * Android keyboard: only digits, big keys, and it fits the cover screen (the
 * system keyboard would cover all of it). The first key press replaces the value.
 */
export function Keypad(props: {
  label: string;
  unit: string;
  value: number;
  decimals: boolean;
  min: number;
  max: number;
  /** Cover screen: 3 rows of 4 keys (bigger keys than the usual 4 rows of 3). */
  wide?: boolean;
  onDone: (v: number) => void;
  onCancel: () => void;
}) {
  // The typed text lives in a ref too, so a fast Enter (or Done) always sees the latest digits.
  const [text, setText] = useState<string | null>(null); // null = still showing the old value
  const textRef = useRef<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const shown = text ?? fmt(props.value);

  function press(k: string) {
    setErr(null);
    const cur = textRef.current ?? '';
    let next = cur;
    if (k === '⌫') next = cur.slice(0, -1);
    else if (k === '.') {
      if (props.decimals && !cur.includes('.')) next = (cur || '0') + '.';
    } else if (!(cur.includes('.') && cur.split('.')[1].length >= 2)) {
      const n = cur === '0' ? k : cur + k;
      if (n.replace('.', '').length <= 5) next = n;
    }
    textRef.current = next;
    setText(next);
  }

  function done() {
    const t = textRef.current;
    if (t === null) return props.onCancel();
    const v = Number(t);
    if (t === '' || !Number.isFinite(v) || v < props.min || v > props.max) {
      setErr(`${props.min}–${props.max} ${props.unit}`);
      return;
    }
    props.onDone(Math.round(v * 100) / 100);
  }

  // Hardware keyboard (desktop): digits, Backspace, Enter, Escape. Registered once; reads the latest handlers.
  const handlers = useRef({ press, done, cancel: props.onCancel });
  handlers.current = { press, done, cancel: props.onCancel };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const h = handlers.current;
      if (/^[0-9]$/.test(e.key)) h.press(e.key);
      else if (e.key === '.' || e.key === ',') h.press('.');
      else if (e.key === 'Backspace') h.press('⌫');
      else if (e.key === 'Enter') h.done();
      else if (e.key === 'Escape') h.cancel();
      else return;
      e.preventDefault();
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);

  const dot = props.decimals ? '.' : '';
  const keys = props.wide
    ? ['1', '2', '3', '⌫', '4', '5', '6', dot, '7', '8', '9', '0']
    : ['1', '2', '3', '4', '5', '6', '7', '8', '9', dot, '0', '⌫'];

  return (
    <>
      <div class="sheet-backdrop" onClick={props.onCancel} />
      <div class="keypad screen" role="dialog" aria-label={`${props.label} keypad`} data-testid="keypad">
        <div class="top kp-display">
          <span class="kp-label">{props.label}</span>
          <span class={`kp-value ${text === null ? 'stale' : ''}`} data-testid="keypad-value">
            {shown || '0'}
            <small>{props.unit}</small>
          </span>
        </div>
        <main class="main">
          <div class={`kp-keys ${props.wide ? 'wide' : ''}`}>
            {keys.map((k, i) =>
              k ? (
                <button type="button" key={k} class="kp-key" onClick={() => press(k)} aria-label={k === '⌫' ? 'Delete digit' : k}>
                  {k}
                </button>
              ) : (
                <span key={`blank${i}`} />
              ),
            )}
          </div>
        </main>
        <footer class="bottom">
          <div class="cutout-spacer" aria-hidden="true" />
          <div class="bottom-content">
            <button type="button" class="bar-btn icon-btn" aria-label="Cancel" onClick={props.onCancel}>
              <CloseIcon />
            </button>
            <button type="button" class="bar-btn primary kp-done" onClick={done} data-testid="keypad-done">
              <CheckIcon />
              <span class="ell">{err ?? (shown ? `${shown} ${props.unit}` : 'Done')}</span>
            </button>
          </div>
        </footer>
      </div>
    </>
  );
}

export function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}
