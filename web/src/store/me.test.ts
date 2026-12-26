import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import meFixture from '../../../contracts/fixtures/me.json';
import type { Me, Staff } from '../api/types';
import { useMeStore } from './me';

const patchMe = vi.hoisted(() => vi.fn<(p: { theme?: string }) => Promise<Staff>>());
const getMe = vi.hoisted(() => vi.fn<() => Promise<Me>>());
vi.mock('../api/endpoints', () => ({ getMe, patchMe }));

const me = (meFixture as { response: Me }).response;

beforeEach(() => {
  useMeStore.setState({ status: 'ready', me, error: null });
});
afterEach(() => {
  patchMe.mockReset();
  getMe.mockReset();
});

describe('setTheme', () => {
  it('shows the new theme at once and keeps what the server answered', async () => {
    let answer: (s: Staff) => void = () => undefined;
    patchMe.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const done = useMeStore.getState().setTheme('light');
    expect(useMeStore.getState().me?.staff.theme).toBe('light');
    expect(patchMe).toHaveBeenCalledWith({ theme: 'light' });
    answer({ ...me.staff, theme: 'light' });
    await done;
    expect(useMeStore.getState().me?.staff.theme).toBe('light');
  });

  it('takes the theme back when the server refuses', async () => {
    patchMe.mockRejectedValue(new Error('offline'));
    await expect(useMeStore.getState().setTheme('light')).rejects.toThrow('offline');
    expect(useMeStore.getState().me?.staff.theme).toBe('dark');
  });

  it('sends nothing when the theme does not change', async () => {
    await useMeStore.getState().setTheme('dark');
    expect(patchMe).not.toHaveBeenCalled();
  });
});

// tech.md §9 v14: the profile follows the server behind the screen.
describe('refresh', () => {
  const offShift: Me = { ...me, staff: { ...me.staff, on_shift: false, shift_started_at: null } };

  it('replaces the profile without a loading state', async () => {
    getMe.mockResolvedValue(offShift);
    const done = useMeStore.getState().refresh();
    expect(useMeStore.getState().status).toBe('ready');
    await done;
    expect(useMeStore.getState().me).toEqual(offShift);
  });

  it('keeps the profile when the request fails', async () => {
    getMe.mockRejectedValue(new Error('offline'));
    await useMeStore.getState().refresh();
    expect(useMeStore.getState()).toMatchObject({ status: 'ready', me, error: null });
  });

  it('asks once more for a change announced while a request is in the air', async () => {
    getMe.mockResolvedValueOnce(me).mockResolvedValueOnce(offShift);
    const first = useMeStore.getState().refresh();
    void useMeStore.getState().refresh();
    void useMeStore.getState().refresh();
    await first;
    expect(getMe).toHaveBeenCalledTimes(2);
    expect(useMeStore.getState().me).toEqual(offShift);
  });

  it('does not bring a member back after a logout', async () => {
    getMe.mockResolvedValue(me);
    const done = useMeStore.getState().refresh();
    useMeStore.getState().reset();
    await done;
    expect(useMeStore.getState().me).toBeNull();
    await useMeStore.getState().refresh();
    expect(getMe).toHaveBeenCalledTimes(1);
  });
});
