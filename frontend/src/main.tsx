import { render } from 'preact';
import { App } from './app';
import { applyAccent } from './config';
import { loadInitial, refresh } from './data';
import { restoreRoute } from './route';
import { initSets } from './sets';
import './styles.css';
import { applyCompactClass } from './viewport';

applyCompactClass();
applyAccent();
restoreRoute();
render(<App />, document.getElementById('app')!);
void loadInitial();
void initSets();

// Refresh the tree and "Last time" whenever the app comes back to the foreground.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void refresh();
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  // When a new version's service worker takes over, reload once so the new files are used
  // straight away (not on the open after next). Skipped on the very first install.
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return;
    reloaded = true;
    location.reload();
  });
  navigator.serviceWorker
    .register('./sw.js')
    .then((reg) => {
      // Look for a new version whenever the app is brought back to the foreground.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') void reg.update().catch(() => undefined);
      });
    })
    .catch((err) => console.warn('Service worker not registered', err));
}
