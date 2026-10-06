import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import meFixture from '../../../contracts/fixtures/me.json';
import type { Me, Staff } from '../api/types';
import { useMeStore } from './me';

const patchMe = vi.hoisted(() => vi.fn<(p: { theme?: string }) => Promise<Staff>>());
vi.mock('../api/endpoints', () => ({ getMe: vi.fn(), patchMe }));

const me = (meFixture as { response: Me }).response;

beforeEach(() => {
  useMeStore.setState({ status: 'ready', me, error: null });
});
afterEach(() => {
  patchMe.mockReset();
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
