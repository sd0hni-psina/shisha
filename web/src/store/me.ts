import { create } from 'zustand';

import { getMe, patchMe } from '../api/endpoints';
import type { Me, Shift, Theme } from '../api/types';

export type MeStatus = 'idle' | 'loading' | 'ready' | 'error';

type MeState = {
  status: MeStatus;
  me: Me | null;
  error: Error | null;
  load: () => Promise<void>;
  /**
   * GET /me again behind the current screen (tech.md §9 v14): no loading state, and a failure keeps the
   * profile as it is. Does nothing before the first load.
   */
  refresh: () => Promise<void>;
  /** PATCH /me with the new theme, shown at once and taken back if the server refuses. */
  setTheme: (theme: Theme) => Promise<void>;
  /** Puts the code POST /venues/current/rotate-code answered into the venue (tech.md §12 v8). */
  setJoinCode: (code: string) => void;
  /** Puts the answer of POST /shifts/start or /shifts/end into the member (tech.md §7 v13, P2). */
  setShift: (shift: Shift) => void;
  /** Forgets the member: another login must not see the previous one. */
  reset: () => void;
};

let inFlight: Promise<void> | null = null;
let refreshing: Promise<void> | null = null;
// A change announced while a refresh is in the air may be missing from its answer: ask once more.
let refreshAgain = false;

const toError = (err: unknown): Error => (err instanceof Error ? err : new Error(String(err)));

/** GET /me for the current session. Concurrent load() calls share one request. */
export const useMeStore = create<MeState>((set, get) => ({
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
      .catch((err: unknown) => set({ status: 'error', error: toError(err) }))
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  },
  refresh: () => {
    if (get().me === null) {
      return Promise.resolve();
    }
    if (refreshing !== null) {
      refreshAgain = true;
      return refreshing;
    }
    const run = async () => {
      do {
        refreshAgain = false;
        try {
          const me = await getMe();
          // A logout or another login meanwhile owns the store now.
          if (get().me?.staff.id === me.staff.id) {
            set({ me });
          }
        } catch {
          // The next snapshot asks again; api/client.ts already handled a dead session.
        }
      } while (refreshAgain);
    };
    refreshing = run().finally(() => {
      refreshing = null;
    });
    return refreshing;
  },
  setTheme: async (theme) => {
    const before = get().me;
    if (before === null || before.staff.theme === theme) {
      return;
    }
    set({ me: { ...before, staff: { ...before.staff, theme } } });
    try {
      const staff = await patchMe({ theme });
      const current = get().me;
      if (current !== null && current.staff.id === staff.id) {
        set({ me: { ...current, staff } });
      }
    } catch (err) {
      const current = get().me;
      if (current !== null && current.staff.id === before.staff.id) {
        set({ me: { ...current, staff: { ...current.staff, theme: before.staff.theme } } });
      }
      throw toError(err);
    }
  },
  setJoinCode: (code) => {
    const me = get().me;
    if (me !== null) {
      set({ me: { ...me, venue: { ...me.venue, join_code: code } } });
    }
  },
  setShift: (shift) => {
    const me = get().me;
    if (me === null) {
      return;
    }
    const open = shift.ended_at === null;
    set({ me: { ...me, staff: { ...me.staff, on_shift: open, shift_started_at: open ? shift.started_at : null } } });
  },
  reset: () => set({ status: 'idle', me: null, error: null }),
}));
