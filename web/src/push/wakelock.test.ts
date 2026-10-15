import { describe, expect, it, vi } from 'vitest';

import { StationWakeLock, type WakeLockDeps } from './wakelock';

function fakeDeps(over: Partial<WakeLockDeps> = {}): WakeLockDeps & { fire: (visible: boolean) => void; release: ReturnType<typeof vi.fn> } {
  let visible = true;
  const listeners = new Set<() => void>();
  const release = vi.fn(() => Promise.resolve());
  return {
    request: vi.fn(() => Promise.resolve({ release })),
    target: {
      addEventListener: (_type, listener) => listeners.add(listener as () => void),
      removeEventListener: (_type, listener) => listeners.delete(listener as () => void),
    },
    isVisible: () => visible,
    fire: (next: boolean) => {
      visible = next;
      for (const l of listeners) l();
    },
    release,
    ...over,
  };
}

describe('StationWakeLock', () => {
  it('does nothing when the API is absent', async () => {
    const deps = fakeDeps({ request: undefined });
    new StationWakeLock(deps).enable();
    await Promise.resolve();
    expect(deps.request).toBeUndefined();
  });

  it('requests the lock on enable', async () => {
    const deps = fakeDeps();
    new StationWakeLock(deps).enable();
    await Promise.resolve();
    expect(deps.request).toHaveBeenCalledTimes(1);
  });

  it('releases the sentinel when the tab goes to background and reacquires on return', async () => {
    const deps = fakeDeps();
    new StationWakeLock(deps).enable();
    await Promise.resolve();
    deps.fire(false);
    await Promise.resolve();
    expect(deps.release).toHaveBeenCalledOnce();
    deps.fire(true);
    await Promise.resolve();
    expect(deps.request).toHaveBeenCalledTimes(2);
  });

  it('releases on disable and never reacquires on a later return from background', async () => {
    const deps = fakeDeps();
    const lock = new StationWakeLock(deps);
    lock.enable();
    await Promise.resolve();
    lock.disable();
    await Promise.resolve();
    deps.fire(false);
    deps.fire(true);
    await Promise.resolve();
    expect(deps.request).toHaveBeenCalledTimes(1);
  });

  it('never requests a second lock while one is already held', async () => {
    const deps = fakeDeps();
    const lock = new StationWakeLock(deps);
    lock.enable();
    await Promise.resolve();
    lock.enable();
    await Promise.resolve();
    expect(deps.request).toHaveBeenCalledTimes(1);
  });
});
