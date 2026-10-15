import { renderHook } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stationEnabled } from '../../store/prefs';
import { isStationMode, setStationMode, useStationMode, watchStationMode } from './station';

const wakeLock = vi.hoisted(() => ({ enable: vi.fn(), disable: vi.fn() }));
vi.mock('../../push/wakelock', () => ({ stationWakeLock: () => wakeLock }));

beforeEach(() => {
  setStationMode(false);
  wakeLock.enable.mockClear();
  wakeLock.disable.mockClear();
});
afterEach(() => {
  setStationMode(false);
});

// tech.md §10 v12 (P6): per-device only, holds the screen on while enabled, off by default.
describe('setStationMode', () => {
  it('turns on, persists to this device, and holds the screen awake', () => {
    setStationMode(true);
    expect(isStationMode()).toBe(true);
    expect(stationEnabled()).toBe(true);
    expect(wakeLock.enable).toHaveBeenCalledOnce();
    expect(wakeLock.disable).not.toHaveBeenCalled();
  });

  it('turns off and releases the screen lock', () => {
    setStationMode(true);
    setStationMode(false);
    expect(isStationMode()).toBe(false);
    expect(stationEnabled()).toBe(false);
    expect(wakeLock.disable).toHaveBeenCalledOnce();
  });

  it('notifies every watcher of the change', () => {
    const listener = vi.fn();
    const stop = watchStationMode(listener);
    setStationMode(true);
    expect(listener).toHaveBeenCalledOnce();
    stop();
    setStationMode(false);
    expect(listener).toHaveBeenCalledOnce();
  });
});

describe('useStationMode', () => {
  it('re-renders with the current value as it changes', () => {
    const { result } = renderHook(() => useStationMode());
    expect(result.current).toBe(false);
    act(() => {
      setStationMode(true);
    });
    expect(result.current).toBe(true);
  });
});
