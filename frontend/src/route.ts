import { useEffect, useState } from 'preact/hooks';

/**
 * Hash routes, so a reload (e.g. folding/unfolding the Flip) lands on the same screen.
 *   #/            Home
 *   #/c/<id>      category
 *   #/x/<id>      exercise (log screen)
 *   #/settings    settings
 */
export type Route =
  | { name: 'home' }
  | { name: 'cat'; id: string }
  | { name: 'ex'; id: string }
  | { name: 'settings' };

const LAST_ROUTE_KEY = 'wl.route';

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  if (parts[0] === 'c' && parts[1]) return { name: 'cat', id: parts[1] };
  if (parts[0] === 'x' && parts[1]) return { name: 'ex', id: parts[1] };
  if (parts[0] === 'settings') return { name: 'settings' };
  return { name: 'home' };
}

export function href(r: Route): string {
  switch (r.name) {
    case 'cat':
      return `#/c/${encodeURIComponent(r.id)}`;
    case 'ex':
      return `#/x/${encodeURIComponent(r.id)}`;
    case 'settings':
      return '#/settings';
    default:
      return '#/';
  }
}

export function navigate(r: Route, replace = false) {
  const h = href(r);
  if (location.hash === h) return;
  if (replace) location.replace(h);
  else location.hash = h;
}

/** On a cold start with no hash, go back to the last screen (covers fold/unfold reloads). */
export function restoreRoute() {
  if (location.hash && location.hash !== '#') return;
  const saved = localStorage.getItem(LAST_ROUTE_KEY);
  if (saved && saved !== '#/') location.replace(saved);
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const on = () => {
      setRoute(parseHash(location.hash));
      localStorage.setItem(LAST_ROUTE_KEY, location.hash || '#/');
    };
    on();
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return route;
}
