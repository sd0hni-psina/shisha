import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Me } from '../../api/types';
import { ru } from '../../i18n/ru';
import { useMeStore } from '../../store/me';
import { storeSelectedHall } from '../../store/prefs';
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
      { path: '/hall/:hallId', element: <RequireSession><p>hall</p></RequireSession> },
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

const hall = (id: string) => ({ id, venue_id: 'v', name: id, field_w: 160, field_h: 100, sort_order: 0 });
const me = (halls: string[]): Me => ({
  staff: {
    id: 's', venue_id: 'v', display_name: 'Ерлан', role: 'master', theme: 'dark', blocked: false,
    confirmed: true, merged_into: null, merged_into_name: null, on_shift: false, shift_started_at: null,
  },
  venue: { id: 'v', name: 'Кальянная', join_code: '4815', timezone: 'Asia/Atyrau' },
  halls: halls.map(hall),
});

beforeEach(() => {
  standalone(true);
  useMeStore.setState({ status: 'ready', me: me(['h1', 'h2']), error: null });
  localStorage.clear();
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
    ['join in a tab goes to the install screen', false, 'anonymous', '/join', '/install'],
    ['the profile without a session goes to join', true, 'anonymous', '/settings/profile', '/join'],
    ['the profile in a tab goes to the install screen', false, 'authenticated', '/settings/profile', '/install'],
  ] as const)('%s', (_name, installed, status, from, to) => {
    standalone(installed);
    session(status);
    const router = renderAt(from);
    expect(router.state.location.pathname).toBe(to);
  });

  // tech.md §12 v5: "/" opens the hall the master picked, or the first one.
  it.each([
    ['a session goes to the first hall', null, ['h1', 'h2'], '/hall/h1'],
    ['a session goes to the picked hall', 'h2', ['h1', 'h2'], '/hall/h2'],
    ['a picked hall that is gone falls back to the first', 'gone', ['h1', 'h2'], '/hall/h1'],
    ['a venue without halls goes to the profile', null, [], '/settings/profile'],
  ] as const)('%s', (_name, picked, halls, to) => {
    if (picked !== null) {
      storeSelectedHall(picked);
    }
    useMeStore.setState({ status: 'ready', me: me([...halls]), error: null });
    session('authenticated');
    expect(renderAt('/').state.location.pathname).toBe(to);
  });

  it('waits for the profile before it picks a hall', () => {
    const load = vi.fn(() => Promise.resolve());
    useMeStore.setState({ status: 'idle', me: null, error: null, load });
    session('authenticated');
    const router = renderAt('/');
    expect(router.state.location.pathname).toBe('/');
    expect(load).toHaveBeenCalledOnce();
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
