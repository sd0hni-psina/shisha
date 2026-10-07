import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';

import { useHallStore } from '../../store/hall';
import { isBrowserOnline, watchBrowserOnline } from '../../ws/online';
import type { WsStatus } from '../../ws/client';

/** A socket this long without the snapshot of its connection means no link (tech.md §12 v8). */
export const LINK_GRACE_MS = 3000;

/** The hall socket is not usable: not open, or open but still without its snapshot. */
export function hallLinkDown(connection: WsStatus, seq: number | null): boolean {
  return connection !== 'open' || seq === null;
}

/** true once flag has stayed true for ms; false at once when it turns false. */
export function useHeldFor(flag: boolean, ms: number): boolean {
  const [held, setHeld] = useState(false);
  const [seen, setSeen] = useState(flag);
  // A drop resets during render, so the next rise waits the whole time again.
  if (seen !== flag) {
    setSeen(flag);
    if (!flag) {
      setHeld(false);
    }
  }
  useEffect(() => {
    if (!flag) {
      return undefined;
    }
    const timer = setTimeout(() => setHeld(true), ms);
    return () => clearTimeout(timer);
  }, [flag, ms]);
  return flag && held;
}

/** The browser reports no network: the rule of the settings screens. */
export function useBrowserOffline(): boolean {
  return !useSyncExternalStore(watchBrowserOnline, isBrowserOnline, () => true);
}

/**
 * The rule of the hall route: the browser reports no network, or the hall socket has had no snapshot of
 * its connection for LINK_GRACE_MS. The grace keeps a short reconnect from flashing the banner.
 */
export function useHallOffline(): boolean {
  const down = useHallStore((s) => hallLinkDown(s.connection, s.seq));
  const longDown = useHeldFor(down, LINK_GRACE_MS);
  return useBrowserOffline() || longDown;
}

/** The hall route computes offline once and hands it to the map, the lists and the object sheet. */
export const OfflineContext = createContext(false);

/** Whether mutation buttons must stay disabled on this screen. */
export function useOffline(): boolean {
  return useContext(OfflineContext);
}
