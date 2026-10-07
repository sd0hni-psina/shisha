import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ru } from '../../i18n/ru';
import { isBrowserOnline, watchBrowserOnline } from '../../ws/online';
import { OfflineBanner } from './OfflineBanner';
import { hallLinkDown, LINK_GRACE_MS, useHeldFor } from './offline';

afterEach(cleanup);

describe('hallLinkDown', () => {
  it.each([
    ['open with a snapshot', 'open', 12, false],
    ['open before the snapshot', 'open', null, true],
    ['connecting', 'connecting', null, true],
    ['closed with an old seq', 'closed', 12, true],
  ] as const)('%s', (_name, connection, seq, down) => {
    expect(hallLinkDown(connection, seq)).toBe(down);
  });
});

describe('useHeldFor', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('turns true only after the flag held for the whole grace and false at once', () => {
    const { result, rerender } = renderHook(({ flag }) => useHeldFor(flag, LINK_GRACE_MS), { initialProps: { flag: true } });
    expect(result.current).toBe(false);
    act(() => {
      vi.advanceTimersByTime(LINK_GRACE_MS - 1);
    });
    expect(result.current).toBe(false);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(true);
    rerender({ flag: false });
    expect(result.current).toBe(false);
  });

  it('starts the grace over after a short drop, so a quick reconnect never shows the banner', () => {
    const { result, rerender } = renderHook(({ flag }) => useHeldFor(flag, LINK_GRACE_MS), { initialProps: { flag: true } });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    rerender({ flag: false });
    rerender({ flag: true });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(result.current).toBe(false);
  });
});

describe('browser online wrapper', () => {
  it('counts a browser without the flag as online', () => {
    expect(isBrowserOnline({})).toBe(true);
    expect(isBrowserOnline({ onLine: true })).toBe(true);
    expect(isBrowserOnline({ onLine: false })).toBe(false);
    expect(isBrowserOnline(undefined)).toBe(true);
  });

  it('listens to online and offline and stops', () => {
    const target = new EventTarget();
    const listener = vi.fn();
    const stop = watchBrowserOnline(listener, target);
    target.dispatchEvent(new Event('offline'));
    target.dispatchEvent(new Event('online'));
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    target.dispatchEvent(new Event('offline'));
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('OfflineBanner', () => {
  it('shows the words of tech.md §12 v8 only when offline', () => {
    const { rerender } = render(<OfflineBanner show={false} />);
    expect(screen.queryByRole('status')).toBeNull();
    rerender(<OfflineBanner show />);
    expect(screen.getByRole('status').textContent).toContain(ru.offline.banner);
  });
});
