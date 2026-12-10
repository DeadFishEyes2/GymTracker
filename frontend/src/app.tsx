import { useEffect, useMemo } from 'preact/hooks';
import { ViewportOverlay } from './components';
import { config } from './config';
import { data } from './data';
import { navigate, useRoute } from './route';
import { LogScreen } from './log';
import { CategoryScreen, HomeScreen, LoadingScreen, SettingsScreen } from './screens';
import { Toaster } from './toaster';
import { useStore } from './store';
import { indexTree, isVisible } from './tree';
import { useViewport } from './viewport';

export function App() {
  const route = useRoute();
  const d = useStore(data);
  const cfg = useStore(config);
  const vp = useViewport();
  const ix = useMemo(() => (d.boot ? indexTree(d.boot.tree) : null), [d.boot]);

  // A route to a button that no longer exists (renamed tree, other Sheet): go Home.
  const missing =
    !!ix &&
    (route.name === 'cat' || route.name === 'ex') &&
    (!isVisible(ix, route.id) || ix.byId.get(route.id)?.kind !== (route.name === 'cat' ? 'category' : 'exercise'));
  useEffect(() => {
    if (missing) navigate({ name: 'home' }, true);
  }, [missing]);

  let screen;
  if (route.name === 'settings') screen = <SettingsScreen d={d} />;
  else if (!d.boot || !ix) screen = <LoadingScreen d={d} />;
  else if (route.name === 'cat' && !missing) screen = <CategoryScreen id={route.id} ix={ix} vp={vp} />;
  else if (route.name === 'ex' && !missing) screen = <LogScreen key={route.id} id={route.id} boot={d.boot} ix={ix} vp={vp} />;
  else screen = <HomeScreen d={d} ix={ix} vp={vp} />;

  return (
    <>
      {screen}
      <Toaster />
      {cfg.showViewport && <ViewportOverlay vp={vp} />}
    </>
  );
}
