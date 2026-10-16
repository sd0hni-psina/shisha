import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import meFixture from '../../../../contracts/fixtures/me.json';
import { ApiError, NetworkError } from '../../api/errors';
import type { Me } from '../../api/types';
import { ru } from '../../i18n/ru';
import { useMeStore } from '../../store/me';
import { setStationMode } from '../station/station';
import ProfileScreen from './ProfileScreen';

const me = (meFixture as { response: Me }).response;
const getMe = vi.hoisted(() => vi.fn<() => Promise<Me>>());
const patchMe = vi.hoisted(() => vi.fn<(p: { theme?: string }) => Promise<Me['staff']>>());
const logout = vi.hoisted(() => vi.fn<() => Promise<void>>());

vi.mock('../../api/endpoints', () => ({ getMe, patchMe, logout, getVapidKey: vi.fn(), saveSubscription: vi.fn() }));
// The panels have their own tests; here they only need to render.
vi.mock('./ConnectionPanel', () => ({ ConnectionPanel: ({ hallId }: { hallId: string }) => <div data-testid="connection">{hallId}</div> }));
vi.mock('./PushPanel', () => ({ PushPanel: () => <div data-testid="push" /> }));

function renderProfile() {
  const router = createMemoryRouter(
    [
      { path: '/settings/profile', element: <ProfileScreen /> },
      { path: '/settings/layout', element: <p>layout</p> },
      { path: '/', element: <p>entry</p> },
    ],
    { initialEntries: ['/settings/profile'] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => {
  useMeStore.setState({ status: 'idle', me: null, error: null });
});
afterEach(() => {
  cleanup();
  getMe.mockReset();
  patchMe.mockReset();
  logout.mockReset();
  setStationMode(false);
});

describe('ProfileScreen', () => {
  it('loads GET /me and shows the member and the halls, but not the code: a master (tech.md §7 v13, T6)', async () => {
    getMe.mockResolvedValue(me);
    renderProfile();
    expect(await screen.findByText('Ерлан')).toBeTruthy();
    expect(screen.getByText(ru.profile.roles.master)).toBeTruthy();
    expect(screen.queryByText(ru.profile.joinCode)).toBeNull();
    expect(screen.getByText('Зал у окна')).toBeTruthy();
    expect(screen.getByText(ru.profile.hallSize(60, 60))).toBeTruthy();
    expect(screen.getByTestId('push')).toBeTruthy();
    expect(getMe).toHaveBeenCalledTimes(1);
  });

  // tech.md §7 v13, T6: owner and admin still see the real code the server now sends them (a master's
  // GET /me answers it blank, fixture me.json included).
  it.each(['owner', 'admin'] as const)('shows the venue code to a %s', async (role) => {
    getMe.mockResolvedValue({ ...me, staff: { ...me.staff, role }, venue: { ...me.venue, join_code: '4815' } });
    renderProfile();
    expect(await screen.findByText(ru.profile.joinCode)).toBeTruthy();
    expect(screen.getByText('4815')).toBeTruthy();
  });

  // tech.md §12 v12 (T32): the Диагностика block, ConnectionPanel inside it, is owner only — admin
  // and master see no trace of it, not only its buttons.
  it.each([
    ['owner', true],
    ['admin', false],
    ['master', false],
  ] as const)('shows the diagnostics block to a %s: %s', async (role, shown) => {
    getMe.mockResolvedValue({ ...me, staff: { ...me.staff, role } });
    renderProfile();
    expect(await screen.findByText(ru.profile.roles[role])).toBeTruthy();
    expect(screen.queryByText(ru.profile.diagnostics) !== null).toBe(shown);
    expect(screen.queryByTestId('connection') !== null).toBe(shown);
  });

  // tech.md §12 v5: owner and admin reach the layout editor from the profile, a master does not.
  it.each([
    ['owner', true],
    ['admin', true],
    ['master', false],
  ] as const)('shows the layout button to a %s: %s', async (role, shown) => {
    getMe.mockResolvedValue({ ...me, staff: { ...me.staff, role } });
    const router = renderProfile();
    expect(await screen.findByText(ru.profile.roles[role])).toBeTruthy();
    const button = screen.queryByRole('button', { name: ru.profile.layout });
    expect(button !== null).toBe(shown);
    if (button !== null) {
      fireEvent.click(button);
      await waitFor(() => expect(router.state.location.pathname).toBe('/settings/layout'));
    }
  });

  it('goes back to the entry route', async () => {
    getMe.mockResolvedValue(me);
    const router = renderProfile();
    fireEvent.click(await screen.findByRole('button', { name: ru.profile.back }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });

  it('explains a failed load and retries on request', async () => {
    getMe.mockRejectedValueOnce(new ApiError(403, 'forbidden', 'Недостаточно прав', null));
    renderProfile();
    expect(await screen.findByText(ru.errors.forbidden)).toBeTruthy();
    getMe.mockResolvedValueOnce(me);
    fireEvent.click(screen.getByRole('button', { name: ru.profile.retry }));
    expect(await screen.findByText('Ерлан')).toBeTruthy();
  });

  it('says the server is unreachable on a network failure', async () => {
    getMe.mockRejectedValueOnce(new NetworkError('Failed to fetch'));
    renderProfile();
    expect(await screen.findByText(ru.profile.offline)).toBeTruthy();
  });

  // tech.md §17 slice 1: the theme picked in the profile goes to PATCH /me and survives a restart.
  it('switches the theme on the server and on the screen', async () => {
    getMe.mockResolvedValue(me);
    patchMe.mockResolvedValue({ ...me.staff, theme: 'light' });
    renderProfile();
    fireEvent.click(await screen.findByRole('radio', { name: ru.profile.themes.light }));
    expect(patchMe).toHaveBeenCalledWith({ theme: 'light' });
    await waitFor(() => expect(screen.getByRole('radio', { name: ru.profile.themes.light }).getAttribute('aria-checked')).toBe('true'));
  });

  it('takes the theme back and says so when the server refuses it', async () => {
    getMe.mockResolvedValue(me);
    patchMe.mockRejectedValue(new NetworkError('Failed to fetch'));
    renderProfile();
    fireEvent.click(await screen.findByRole('radio', { name: ru.profile.themes.light }));
    expect(await screen.findByText(ru.profile.themeFailed)).toBeTruthy();
    expect(screen.getByRole('radio', { name: ru.profile.themes.dark }).getAttribute('aria-checked')).toBe('true');
  });

  it('logs out through the server', async () => {
    getMe.mockResolvedValue(me);
    logout.mockResolvedValue();
    renderProfile();
    fireEvent.click(await screen.findByRole('button', { name: ru.profile.logout }));
    await waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
  });

  // tech.md §10 v12 (P6): a per-device toggle, off by default, that never calls the server.
  it('turns Station mode on and off, local to this device', async () => {
    getMe.mockResolvedValue(me);
    renderProfile();
    const on = await screen.findByRole('radio', { name: ru.profile.stationStates.on });
    expect(on.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(on);
    expect(on.getAttribute('aria-checked')).toBe('true');
    expect(patchMe).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: ru.profile.stationStates.off }));
    expect(on.getAttribute('aria-checked')).toBe('false');
  });

  it('shares one request between concurrent loads', async () => {
    getMe.mockResolvedValue(me);
    await Promise.all([useMeStore.getState().load(), useMeStore.getState().load()]);
    expect(getMe).toHaveBeenCalledTimes(1);
    expect(useMeStore.getState().status).toBe('ready');
  });
});
