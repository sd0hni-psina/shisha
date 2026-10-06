import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';

import './ui/fonts.css';
import './ui/tokens.css';

import { setAccessToken } from './api/client';
import { UpdatePrompt } from './features/update/UpdatePrompt';
import { useUpdateStore } from './features/update/updateStore';
import { registerServiceWorker } from './push/registration';
import { router } from './routes';
import { applyTheme } from './ui';
import { readStoredTheme } from './ui/theme';

applyTheme(readStoredTheme());

// Until slice 1 brings the login, the dev build takes a token from `make token` (tech.md §14 v3).
// The production bundle never reads it: import.meta.env.DEV is false there.
if (import.meta.env.DEV && import.meta.env.VITE_DEV_ACCESS_TOKEN) {
  setAccessToken(import.meta.env.VITE_DEV_ACCESS_TOKEN);
}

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
    <UpdatePrompt />
  </StrictMode>,
);
