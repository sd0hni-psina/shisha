import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';

import './ui/fonts.css';
import './ui/tokens.css';

import { initStationMode } from './features/station/station';
import { useUpdateStore } from './features/update/updateStore';
import { listenForInstallPrompt } from './push/install';
import { registerServiceWorker } from './push/registration';
import { enablePush, watchPushOnForeground } from './push/sync';
import { router } from './routes';
import { useHallStore } from './store/hall';
import { useMeStore } from './store/me';
import { keepSessionFresh, pushApi, retryWhenUnreachable, useSessionStore } from './store/session';
import { applyTheme } from './ui';
import { currentTheme, readStoredTheme, storeTheme } from './ui/theme';

applyTheme(readStoredTheme());

// staff.theme wins once GET /me answers, and is kept on the device for the next launch (tech.md §12 v4).
useMeStore.subscribe((state) => {
  const theme = state.me?.staff.theme;
  if (theme !== undefined && theme !== currentTheme()) {
    applyTheme(theme);
    storeTheme(theme);
  }
});

// A new session renews the push subscription without asking, so the server binds it to this session.
useSessionStore.subscribe((state, prev) => {
  if (state.status === 'authenticated' && prev.status !== 'authenticated') {
    void enablePush(pushApi, { prompt: false });
  }
});

// The hall socket lives for as long as the session, not for as long as the hall route is mounted
// (tech.md §9 v12, T26): it starts the first time a hall route picks one and stops only here, once,
// when the session actually ends.
useSessionStore.subscribe((state, prev) => {
  if (state.status !== 'authenticated' && prev.status === 'authenticated') {
    useHallStore.getState().stopHall();
  }
});

listenForInstallPrompt();
keepSessionFresh();
retryWhenUnreachable();
watchPushOnForeground(pushApi);
initStationMode();
void useSessionStore.getState().start();

registerServiceWorker({ onUpdateReady: () => useUpdateStore.getState().announce() }).catch((err: unknown) => {
  // The app works without a service worker, only offline start and push are lost.
  console.error('service worker registration failed', err);
});

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('index.html is missing #root');
}

createRoot(rootElement).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
