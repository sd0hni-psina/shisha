import { create } from 'zustand';

import { getMe } from '../api/endpoints';
import type { Me } from '../api/types';

export type MeStatus = 'idle' | 'loading' | 'ready' | 'error';

type MeState = {
  status: MeStatus;
  me: Me | null;
  error: Error | null;
  load: () => Promise<void>;
};

let inFlight: Promise<void> | null = null;

/** GET /me for the current session. Concurrent load() calls share one request. */
export const useMeStore = create<MeState>((set) => ({
  status: 'idle',
  me: null,
  error: null,
  load: () => {
    if (inFlight !== null) {
      return inFlight;
    }
    set({ status: 'loading', error: null });
    inFlight = getMe()
      .then((me) => set({ status: 'ready', me, error: null }))
      .catch((err: unknown) => set({ status: 'error', error: err instanceof Error ? err : new Error(String(err)) }))
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  },
}));
