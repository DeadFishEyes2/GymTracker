import { render } from 'preact';
import { App } from './app';
import { loadInitial, refresh } from './data';
import { restoreRoute } from './route';
import './styles.css';
import { applyCompactClass } from './viewport';

applyCompactClass();
restoreRoute();
render(<App />, document.getElementById('app')!);
void loadInitial();

// Refresh the tree and "Last time" whenever the app comes back to the foreground.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void refresh();
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('Service worker not registered', err));
}
