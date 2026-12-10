import { useStore } from './store';
import { hideToast, toastStore } from './toast';

/** The one toast. Compact: over the top strip (clear of the camera cutout). Main screen: above the bottom bar. */
export function Toaster() {
  const t = useStore(toastStore);
  if (!t) return null;
  return (
    <div class="toast" role="status" data-testid="toast" key={t.id}>
      <span class="toast-text">{t.text}</span>
      {t.action && (
        <button
          type="button"
          class="toast-btn"
          onClick={() => {
            t.action!.run();
            hideToast();
          }}
        >
          {t.action.label}
        </button>
      )}
    </div>
  );
}
