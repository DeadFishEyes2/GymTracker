import type { ComponentChildren } from 'preact';
import { navigate } from './route';
import type { TreeNode } from './types';
import type { Viewport } from './viewport';

/**
 * Every screen: a top strip, the main area, and a bottom bar. In compact mode
 * (cover screen) the bottom bar is exactly the bottom 25% of the viewport and
 * its left 30% is an empty spacer over the camera cutout.
 */
export function Screen(props: { top?: ComponentChildren; children: ComponentChildren; bottom: ComponentChildren; name: string }) {
  return (
    <div class={`screen screen-${props.name}`} data-screen={props.name}>
      {props.top !== undefined && <div class="top">{props.top}</div>}
      <main class="main">{props.children}</main>
      <footer class="bottom">
        <div class="cutout-spacer" aria-hidden="true" />
        <div class="bottom-content">{props.bottom}</div>
      </footer>
    </div>
  );
}

/** One column of buttons. `onTap` replaces the default (open the category / the exercise). */
export function ButtonGrid({ nodes, onTap }: { nodes: TreeNode[]; onTap?: (n: TreeNode) => void }) {
  if (!nodes.length) return <p class="empty">No buttons here yet.</p>;
  return (
    <div class="grid-wrap">
      <div class="grid">
        {nodes.map((n) => (
          <button
            key={n.node_id}
            type="button"
            class={`tile ${n.kind}`}
            data-node={n.node_id}
            onClick={() => (onTap ? onTap(n) : navigate(n.kind === 'category' ? { name: 'cat', id: n.node_id } : { name: 'ex', id: n.node_id }))}
          >
            <span class="lbl">{n.label}</span>
            {n.kind === 'category' ? (
              <span class="chev" aria-hidden="true">
                <ChevronRight />
              </span>
            ) : (
              <span class="go" aria-hidden="true">
                <PlusIcon />
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

export function GearIcon() {
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

const stroke = { fill: 'none', stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } as const;

export function ChevronRight({ size = 24 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" {...stroke}>
      <path d="m9 5 7 7-7 7" />
    </svg>
  );
}

export function ChevronLeft({ size = 26 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" {...stroke}>
      <path d="m15 5-7 7 7 7" />
    </svg>
  );
}

export function PlusIcon({ size = 18 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" {...stroke} stroke-width={2.6}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function MinusIcon({ size = 28 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" {...stroke} stroke-width={2.6}>
      <path d="M5 12h14" />
    </svg>
  );
}

export function CheckIcon({ size = 24 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" {...stroke} stroke-width={2.6}>
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

export function CloseIcon({ size = 24 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" {...stroke}>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

export function TrashIcon({ size = 24 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" {...stroke} stroke-width={2}>
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
    </svg>
  );
}

export function ClockIcon({ size = 16 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" {...stroke} stroke-width={2}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

export function HomeIcon() {
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z" />
    </svg>
  );
}

/** Resolved env(safe-area-inset-*) values, "top right bottom left". */
function safeAreaInsets(): string {
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
  document.body.appendChild(probe);
  const cs = getComputedStyle(probe);
  const out = [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].join(' ');
  probe.remove();
  return out;
}

/** Settings → "Show viewport": real CSS size of the window, for tuning the compact layout on the Flip 6. */
export function ViewportOverlay({ vp }: { vp: Viewport }) {
  const s = window.screen;
  const vv = window.visualViewport;
  const inset = safeAreaInsets();
  return (
    <>
      <div class="vp-overlay" data-testid="viewport-overlay">
        <div>
          <b>{vp.w} × {vp.h}</b> css px · dpr {vp.dpr.toFixed(3)}
        </div>
        <div>
          = {Math.round(vp.w * vp.dpr)} × {Math.round(vp.h * vp.dpr)} device px
        </div>
        {vv && (
          <div>
            visual {Math.round(vv.width)} × {Math.round(vv.height)}
          </div>
        )}
        <div>
          screen {s.width} × {s.height} · compact {vp.compact ? 'ON' : 'off'}
        </div>
        <div>safe-area {inset}</div>
      </div>
      {vp.compact && <div class="vp-cutout" aria-hidden="true" />}
    </>
  );
}
