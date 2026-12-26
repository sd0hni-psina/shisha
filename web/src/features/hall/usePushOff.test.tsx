import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PushState } from '../../api/types';
import { usePushOff } from './usePushOff';

const getPushState = vi.hoisted(() => vi.fn<() => Promise<PushState>>());
vi.mock('../../api/endpoints', () => ({ getPushState }));

function stubPermission(permission: 'granted' | 'denied' | 'default') {
  vi.stubGlobal('Notification', { permission });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  getPushState.mockReset();
});

// tech.md §10 v12, T11: the chip the hall bar shows when push is not actually working right now.
describe('usePushOff', () => {
  it('is on at once when permission was never granted, without asking the server', async () => {
    stubPermission('default');
    const { result } = renderHook(() => usePushOff());
    expect(result.current.off).toBe(true);
    await waitFor(() => expect(getPushState).not.toHaveBeenCalled());
  });

  it('is off once the server confirms a live subscription', async () => {
    stubPermission('granted');
    getPushState.mockResolvedValue({ subscribed: true, last_sent_at: null });
    const { result } = renderHook(() => usePushOff());
    await waitFor(() => expect(result.current.off).toBe(false));
  });

  it('is on when permission is granted but the server holds no subscription', async () => {
    stubPermission('granted');
    getPushState.mockResolvedValue({ subscribed: false, last_sent_at: null });
    const { result } = renderHook(() => usePushOff());
    await waitFor(() => expect(result.current.off).toBe(true));
  });

  it('checks again on every return from the background', async () => {
    stubPermission('granted');
    getPushState.mockResolvedValueOnce({ subscribed: true, last_sent_at: null }).mockResolvedValueOnce({ subscribed: false, last_sent_at: null });
    const { result } = renderHook(() => usePushOff());
    await waitFor(() => expect(result.current.off).toBe(false));

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(result.current.off).toBe(true));
    expect(getPushState).toHaveBeenCalledTimes(2);
  });

  it('keeps the last known value when the server check fails', async () => {
    stubPermission('granted');
    getPushState.mockResolvedValueOnce({ subscribed: true, last_sent_at: null }).mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => usePushOff());
    await waitFor(() => expect(result.current.off).toBe(false));

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(getPushState).toHaveBeenCalledTimes(2));
    expect(result.current.off).toBe(false);
  });
});
