import { useSyncExternalStore } from 'react';

// Whether any Sheet anywhere in the app is open right now (tech.md §12 v12, T20): the update prompt
// checks this before applying a ready build silently, so a reload never cuts off whatever the master
// has open, such as the plan editor or an object sheet mid-edit.

const listeners = new Set<() => void>();
let openCount = 0;

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

/** Called by Sheet itself on open and on close; not meant to be called from feature code. */
export function markSheetOpen(open: boolean): void {
  openCount += open ? 1 : -1;
  notify();
}

export function isAnySheetOpen(): boolean {
  return openCount > 0;
}

export function watchAnySheetOpen(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAnySheetOpen(): boolean {
  return useSyncExternalStore(watchAnySheetOpen, isAnySheetOpen, () => false);
}

export function resetSheetTrackerForTests(): void {
  openCount = 0;
  listeners.clear();
}
