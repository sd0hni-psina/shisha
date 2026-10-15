import { useSyncExternalStore } from 'react';

import { setStationEnabled, stationEnabled } from '../../store/prefs';
import { stationWakeLock } from '../../push/wakelock';

// Station mode (tech.md §10 v12, P6): a per-device toggle for a phone mounted and shared at one spot
// on the floor, never sent to the server. On, it holds the screen awake and grows the main action
// buttons; off is the default for a master's own phone in a pocket.

let enabled = stationEnabled();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function isStationMode(): boolean {
  return enabled;
}

export function setStationMode(next: boolean): void {
  enabled = next;
  setStationEnabled(next);
  if (next) {
    stationWakeLock().enable();
  } else {
    stationWakeLock().disable();
  }
  notify();
}

export function watchStationMode(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useStationMode(): boolean {
  return useSyncExternalStore(watchStationMode, isStationMode, isStationMode);
}

/** Applies whatever this device remembered, right from launch, so the lock does not wait for a toggle. */
export function initStationMode(): void {
  if (enabled) {
    stationWakeLock().enable();
  }
}
