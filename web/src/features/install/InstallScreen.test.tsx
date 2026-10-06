import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ru } from '../../i18n/ru';
import { listenForInstallPrompt } from '../../push/install';
import InstallScreen from './InstallScreen';

const t = ru.install;
const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';

function stub(userAgent: string, standalone: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(display-mode: standalone)' && standalone, media: query }));
  vi.stubGlobal('navigator', { userAgent, maxTouchPoints: 5 });
}

function renderInstall() {
  const router = createMemoryRouter(
    [
      { path: '/install', element: <InstallScreen /> },
      { path: '/', element: <p>home</p> },
    ],
    { initialEntries: ['/install'] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe('InstallScreen', () => {
  // tech.md §17 slice 1: in a tab the screen explains why and does not lead to the permission request.
  it('shows the Safari steps on an iPhone tab and explains why installing comes first', () => {
    stub(IPHONE_SAFARI, false);
    renderInstall();
    expect(screen.getByText(t.why)).toBeTruthy();
    for (const step of t.steps['ios-safari']) {
      expect(screen.getByText(step)).toBeTruthy();
    }
    expect(screen.getByText(t.shareHint)).toBeTruthy();
    expect(screen.queryByRole('button', { name: ru.push.allow })).toBeNull();
    expect(screen.queryByRole('button', { name: t.installButton })).toBeNull();
  });

  it('offers the Chrome install dialog on Android when the browser allows it', async () => {
    stub(ANDROID_CHROME, false);
    listenForInstallPrompt(window);
    const prompt = vi.fn(() => Promise.resolve());
    window.dispatchEvent(
      Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt, userChoice: Promise.resolve({ outcome: 'accepted' }) }),
    );
    renderInstall();
    for (const step of t.steps.android) {
      expect(screen.getByText(step)).toBeTruthy();
    }
    fireEvent.click(screen.getByRole('button', { name: t.installButton }));
    expect(await screen.findByText(t.installed)).toBeTruthy();
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it('opens the app right away once it runs from the home screen', () => {
    stub(IPHONE_SAFARI, true);
    const router = renderInstall();
    expect(router.state.location.pathname).toBe('/');
  });

  it('lets a developer continue in the tab in the dev build only', async () => {
    stub(IPHONE_SAFARI, false);
    const router = renderInstall();
    fireEvent.click(screen.getByRole('button', { name: t.devContinue }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });
});
