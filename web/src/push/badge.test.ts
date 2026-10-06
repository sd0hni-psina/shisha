import { describe, expect, it, vi } from 'vitest';

import { applyBadge } from './badge';

describe('applyBadge', () => {
  it('reports false and does not throw when the Badging API is absent', async () => {
    await expect(applyBadge(undefined, 3)).resolves.toBe(false);
    await expect(applyBadge({}, 3)).resolves.toBe(false);
  });

  it('sets the count of shown notifications', async () => {
    const target = { setAppBadge: vi.fn(() => Promise.resolve()), clearAppBadge: vi.fn(() => Promise.resolve()) };
    await expect(applyBadge(target, 3)).resolves.toBe(true);
    expect(target.setAppBadge).toHaveBeenCalledWith(3);
    expect(target.clearAppBadge).not.toHaveBeenCalled();
  });

  it('clears the badge when nothing is left', async () => {
    const target = { setAppBadge: vi.fn(() => Promise.resolve()), clearAppBadge: vi.fn(() => Promise.resolve()) };
    await expect(applyBadge(target, 0)).resolves.toBe(true);
    expect(target.clearAppBadge).toHaveBeenCalledOnce();
    expect(target.setAppBadge).not.toHaveBeenCalled();
  });

  it('clears through setAppBadge(0) when clearAppBadge is missing', async () => {
    const target = { setAppBadge: vi.fn(() => Promise.resolve()) };
    await expect(applyBadge(target, 0)).resolves.toBe(true);
    expect(target.setAppBadge).toHaveBeenCalledWith(0);
  });

  it('treats a negative or non-finite count as nothing left', async () => {
    const target = { setAppBadge: vi.fn(() => Promise.resolve()), clearAppBadge: vi.fn(() => Promise.resolve()) };
    await applyBadge(target, -1);
    await applyBadge(target, Number.NaN);
    expect(target.clearAppBadge).toHaveBeenCalledTimes(2);
    expect(target.setAppBadge).not.toHaveBeenCalled();
  });

  it('reports false when the browser refuses the badge', async () => {
    const target = { setAppBadge: vi.fn(() => Promise.reject(new DOMException('denied', 'NotAllowedError'))) };
    await expect(applyBadge(target, 2)).resolves.toBe(false);
  });

  it('calls the API as a method, since browsers throw Illegal invocation on a detached call', async () => {
    class FakeNavigator {
      count: number | undefined;
      setAppBadge(contents?: number): Promise<void> {
        if (!(this instanceof FakeNavigator)) {
          return Promise.reject(new TypeError('Illegal invocation'));
        }
        this.count = contents;
        return Promise.resolve();
      }
    }
    const nav = new FakeNavigator();
    await expect(applyBadge(nav, 5)).resolves.toBe(true);
    expect(nav.count).toBe(5);
  });
});
