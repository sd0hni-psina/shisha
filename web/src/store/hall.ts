import { create } from 'zustand';

import { getAccessToken } from '../api/client';
import { hallSocketUrl, WsClient, type WsDeps, type WsStatus } from '../ws/client';
import type { ServerEnvelope } from '../ws/envelope';
import { initialHallState, reduce, withConnection, type HallStoreState } from './reducer';

type HallStore = HallStoreState & {
  startHall: (hallId: string) => void;
  stopHall: () => void;
  sendEcho: (payload: unknown) => void;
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

export const useHallStore = create<HallStore>((set, get) => {
  const onEnvelope = (env: ServerEnvelope) => {
    const next = reduce(get(), env);
    set(next);
    if (next.needsResync) {
      client?.resubscribe();
    }
  };
  const onStatus = (status: WsStatus) => set(withConnection(get(), status));

  return {
    ...initialHallState,
    startHall: (hallId) => {
      if (client !== null && get().hallId === hallId) {
        return;
      }
      client?.stop();
      set({ ...initialHallState, hallId });
      client = new WsClient(
        { url: () => hallSocketUrl(getAccessToken(), window.location), hallId, onEnvelope, onStatus },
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
  };
});
