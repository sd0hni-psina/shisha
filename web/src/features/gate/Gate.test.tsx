import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ru } from '../../i18n/ru';
import { useSessionStore, type SessionStatus } from '../../store/session';
import { EntryRoute, RequireInstalled, RequireSession } from './Gate';

function standalone(on: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(display-mode: standalone)' && on, media: query }));
}

function renderAt(path: string) {
  const router = createMemoryRouter(
    [
      { path: '/', element: <EntryRoute /> },
      { path: '/install', element: <p>install</p> },
      { path: '/join', element: <RequireInstalled><p>join</p></RequireInstalled> },
      { path: '/settings/profile', element: <RequireSession><p>profile</p></RequireSession> },
    ],
    { initialEntries: [path] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

const start = vi.fn(() => Promise.resolve());

function session(status: SessionStatus) {
  useSessionStore.setState({ status, start });
}

beforeEach(() => {
  standalone(true);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  start.mockClear();
});

describe('entry and guards', () => {
  it.each([
    ['a tab goes to the install screen', false, 'authenticated', '/', '/install'],
    ['no session goes to join', true, 'anonymous', '/', '/join'],
    ['a session goes to the profile', true, 'authenticated', '/', '/settings/profile'],
    ['join in a tab goes to the install screen', false, 'anonymous', '/join', '/install'],
    ['the profile without a session goes to join', true, 'anonymous', '/settings/profile', '/join'],
    ['the profile in a tab goes to the install screen', false, 'authenticated', '/settings/profile', '/install'],
  ] as const)('%s', (_name, installed, status, from, to) => {
    standalone(installed);
    session(status);
    const router = renderAt(from);
    expect(router.state.location.pathname).toBe(to);
  });

  it('waits while the launch checks the cookie', () => {
    session('checking');
    renderAt('/settings/profile');
    expect(screen.getByText(ru.gate.checking)).toBeTruthy();
  });

  it('offers a retry instead of a logout when the server is out of reach', () => {
    session('unreachable');
    renderAt('/');
    fireEvent.click(screen.getByRole('button', { name: ru.gate.retry }));
    expect(start).toHaveBeenCalledTimes(1);
  });
});
