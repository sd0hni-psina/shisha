import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import meFixture from '../../../../contracts/fixtures/me.json';
import { ApiError, NetworkError } from '../../api/errors';
import type { Me } from '../../api/types';
import { ru } from '../../i18n/ru';
import { useMeStore } from '../../store/me';
import ProfileScreen from './ProfileScreen';

const me = (meFixture as { response: Me }).response;
const getMe = vi.hoisted(() => vi.fn<() => Promise<Me>>());

vi.mock('../../api/endpoints', () => ({ getMe, getVapidKey: vi.fn() }));
// The panels have their own tests; here they only need to render.
vi.mock('./ConnectionPanel', () => ({ ConnectionPanel: ({ hallId }: { hallId: string }) => <div data-testid="connection">{hallId}</div> }));
vi.mock('./PushPanel', () => ({ PushPanel: () => <div data-testid="push" /> }));

beforeEach(() => {
  useMeStore.setState({ status: 'idle', me: null, error: null });
});
afterEach(() => {
  cleanup();
  getMe.mockReset();
});

describe('ProfileScreen', () => {
  it('loads GET /me and shows the member, the venue code and the halls', async () => {
    getMe.mockResolvedValue(me);
    render(<ProfileScreen />);
    expect(await screen.findByText('Ерлан')).toBeTruthy();
    expect(screen.getByText(ru.profile.roles.master)).toBeTruthy();
    expect(screen.getByText('4815')).toBeTruthy();
    expect(screen.getByText('Зал у окна')).toBeTruthy();
    expect(screen.getByText(ru.profile.hallSize(60, 60))).toBeTruthy();
    expect(screen.getByTestId('push')).toBeTruthy();
    expect(screen.getByTestId('connection').textContent).toBe(me.halls[0]?.id);
    expect(getMe).toHaveBeenCalledTimes(1);
  });

  it('explains a missing session and retries on request', async () => {
    getMe.mockRejectedValueOnce(new ApiError(401, 'unauthorized', 'Нужен вход', null));
    render(<ProfileScreen />);
    expect(await screen.findByText(ru.profile.noSession)).toBeTruthy();
    getMe.mockResolvedValueOnce(me);
    fireEvent.click(screen.getByRole('button', { name: ru.profile.retry }));
    expect(await screen.findByText('Ерлан')).toBeTruthy();
  });

  it('says the server is unreachable on a network failure', async () => {
    getMe.mockRejectedValueOnce(new NetworkError('Failed to fetch'));
    render(<ProfileScreen />);
    expect(await screen.findByText(ru.profile.offline)).toBeTruthy();
  });

  it('shares one request between concurrent loads', async () => {
    getMe.mockResolvedValue(me);
    await Promise.all([useMeStore.getState().load(), useMeStore.getState().load()]);
    expect(getMe).toHaveBeenCalledTimes(1);
    expect(useMeStore.getState().status).toBe('ready');
  });
});
