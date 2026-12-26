import { create } from 'zustand';

import { confirmSession, getAccessToken } from '../api/client';
import type { Hookah, ServiceEvent } from '../api/types';
import { checkForUpdate } from '../push/registration';
import { deviceNow } from '../ws/clock';
import { hallSocketUrl, RESUBSCRIBE_THROTTLE_MS, WsClient, type WsDeps, type WsStatus } from '../ws/client';
import type { ServerEnvelope } from '../ws/envelope';
import { useMeStore } from './me';
import {
  initialHallState,
  reduce,
  withConnection,
  withEventAnswer,
  withHookahAnswer,
  withLayoutAnswer,
  withLongBackground,
  withStaleClient,
  type HallStoreState,
  type LayoutAnswer,
} from './reducer';

type HallStore = HallStoreState & {
  startHall: (hallId: string) => void;
  stopHall: () => void;
  sendEcho: (payload: unknown) => void;
  /** Puts what a layout request answered on the map before its layout.updated arrives. */
  applyLayoutAnswer: (answer: LayoutAnswer) => void;
  /** Puts what a hookah request answered on the map before its WS event arrives. */
  applyHookahAnswer: (hookah: Hookah) => void;
  /** Puts what «Беру» or «Выполнено» answered on screen before its WS event arrives. */
  applyEventAnswer: (event: ServiceEvent) => void;
};

function browserDeps(): WsDeps {
  return {
    createSocket: (url) => new WebSocket(url),
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
    document: typeof document === 'undefined' ? undefined : document,
    window: typeof window === 'undefined' ? undefined : window,
  };
}

let client: WsClient | null = null;
// tech.md §9 v12 (T16): throttles resubscribe on a seq gap, so a run of messages that each find
// needsResync still true before the fresh snapshot lands does not resend subscribe on every one.
let lastResyncSubscribeAt = 0;

export const useHallStore = create<HallStore>((set, get) => {
  const onEnvelope = (env: ServerEnvelope) => {
    const next = reduce(get(), env);
    set(next);
    // tech.md §9 v14: a confirmation or a shift an administrator closed shows without a restart. The
    // snapshot covers what was missed while the socket was down or the app was in the background.
    const { me, refresh } = useMeStore.getState();
    if (env.type === 'state.snapshot' || (env.type === 'staff.updated' && env.data.staff_id === me?.staff.id)) {
      void refresh();
    }
    if (next.needsResync) {
      const now = deviceNow();
      if (now - lastResyncSubscribeAt >= RESUBSCRIBE_THROTTLE_MS) {
        lastResyncSubscribeAt = now;
        client?.resubscribe();
      }
    }
  };
  const onStatus = (status: WsStatus) => set(withConnection(get(), status));
  const onStaleClient = () => {
    set(withStaleClient(get()));
    void checkForUpdate();
  };
  const onLongBackground = () => set(withLongBackground(get()));

  return {
    ...initialHallState,
    startHall: (hallId) => {
      if (client !== null) {
        if (get().hallId !== hallId) {
          // tech.md §9 v8: another hall on the same socket. The store starts empty for the new hall and
          // waits for its snapshot; envelopes of the old room are dropped by hall_id. staleClient
          // survives the switch: a build stale on one hall is stale on every hall (tech.md §9 v12).
          set({ ...initialHallState, hallId, connection: get().connection, staleClient: get().staleClient });
          client.setHall(hallId);
        }
        return;
      }
      set({ ...initialHallState, hallId });
      lastResyncSubscribeAt = 0;
      client = new WsClient(
        {
          url: () => hallSocketUrl(getAccessToken(), window.location),
          hallId,
          onEnvelope,
          onStatus,
          onForbidden: () => void confirmSession(),
          onStaleClient,
          onLongBackground,
        },
        browserDeps(),
      );
      client.start();
    },
    stopHall: () => {
      client?.stop();
      client = null;
      set({ ...initialHallState });
    },
    sendEcho: (payload) => client?.sendEcho(payload),
    applyLayoutAnswer: (answer) => set(withLayoutAnswer(get(), answer)),
    applyHookahAnswer: (hookah) => set(withHookahAnswer(get(), hookah)),
    applyEventAnswer: (event) => set(withEventAnswer(get(), event)),
  };
});
