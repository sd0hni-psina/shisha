import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import authFixture from '../../../../contracts/fixtures/auth.json';
import { ApiError } from '../../api/errors';
import type { JoinSession } from '../../api/types';
import { ru } from '../../i18n/ru';
import { readSelectedHall } from '../../store/prefs';
import { useSessionStore } from '../../store/session';
import JoinScreen from './JoinScreen';

const join = vi.hoisted(() => vi.fn<(b: { code: string; display_name: string; device_id: string }) => Promise<JoinSession>>());
const enablePush = vi.hoisted(() => vi.fn(() => Promise.resolve('subscribed')));
vi.mock('../../api/endpoints', () => ({ join, getVapidKey: vi.fn(), saveSubscription: vi.fn() }));
vi.mock('../../push/sync', () => ({ enablePush }));

const session = (authFixture as { join: JoinSession }).join;
const t = ru.join;

function renderJoin() {
  const router = createMemoryRouter(
    [
      { path: '/join', element: <JoinScreen /> },
      { path: '/', element: <p>home</p> },
      { path: '/login', element: <p>owner login</p> },
    ],
    { initialEntries: ['/join'] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

function enterCode(code: string) {
  fireEvent.change(screen.getByLabelText(ru.ui.code), { target: { value: code } });
  fireEvent.click(screen.getByRole('button', { name: t.next }));
}

function enterName(name: string) {
  fireEvent.change(screen.getByLabelText(t.nameLabel), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: t.enter }));
}

beforeEach(() => {
  useSessionStore.setState({ status: 'anonymous' });
});
afterEach(() => {
  cleanup();
  join.mockReset();
  enablePush.mockClear();
  localStorage.clear();
});

describe('JoinScreen', () => {
  it('walks code, name and hall, asks for notifications on the hall tap and opens the app', async () => {
    join.mockResolvedValue(session);
    const router = renderJoin();

    expect(screen.getByRole('button', { name: t.next }).hasAttribute('disabled')).toBe(true);
    enterCode('4815');
    expect(screen.getByRole('button', { name: t.enter }).hasAttribute('disabled')).toBe(true);
    enterName('  Дамир ');

    fireEvent.click(await screen.findByText('VIP'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(join).toHaveBeenCalledWith(expect.objectContaining({ code: '4815', display_name: 'Дамир' }));
    expect(enablePush).toHaveBeenCalledWith(expect.anything(), { prompt: true });
    expect(readSelectedHall()).toBe(session.halls[1]?.id);
  });

  it('sends a wrong code back to the first step', async () => {
    join.mockRejectedValue(new ApiError(404, 'invalid_join_code', 'x', null));
    renderJoin();
    enterCode('0000');
    enterName('Дамир');
    expect(await screen.findByText(ru.errors.invalid_join_code)).toBeTruthy();
    expect(screen.getByLabelText(ru.ui.code)).toBeTruthy();
  });

  it('names the wait after too many attempts', async () => {
    join.mockRejectedValue(new ApiError(429, 'rate_limited', 'x', { retry_after_sec: 42 }));
    renderJoin();
    enterCode('0000');
    enterName('Дамир');
    expect(await screen.findByText(t.rateLimited(42))).toBeTruthy();
  });

  it('explains a name that belongs to the owner', async () => {
    join.mockRejectedValue(new ApiError(400, 'validation_failed', 'x', { fields: { display_name: 'taken' } }));
    renderJoin();
    enterCode('4815');
    enterName('Владелец');
    expect(await screen.findByText(t.nameTaken)).toBeTruthy();
  });

  it('tells a blocked master the access is closed', async () => {
    join.mockRejectedValue(new ApiError(403, 'forbidden', 'x', null));
    renderJoin();
    enterCode('4815');
    enterName('Тимур');
    expect(await screen.findByText(t.blocked)).toBeTruthy();
  });

  it('skips the screen when the launch already found a session', () => {
    useSessionStore.setState({ status: 'authenticated' });
    const router = renderJoin();
    expect(router.state.location.pathname).toBe('/');
  });

  it('leads the owner to the owner login', () => {
    const router = renderJoin();
    fireEvent.click(screen.getByRole('button', { name: t.owner }));
    expect(router.state.location.pathname).toBe('/login');
  });
});
