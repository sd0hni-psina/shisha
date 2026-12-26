import { useCallback, useEffect, useState } from 'react';

import { getPushState } from '../../api/endpoints';
import { permissionState } from '../../push/permission';

/**
 * True when push is not actually working for this device right now: permission was not granted, or
 * the server has no live subscription for this session (tech.md §10 v12, T11). Checked on mount and
 * on every return from the background; a read is cheap, unlike the subscription renewal of
 * watchPushOnForeground, so it needs no throttle. A network hiccup on the server check keeps the last
 * known value rather than flipping the chip on. markOn drops the chip right after a subscription the
 * server has just stored (tech.md §12 v15).
 */
export function usePushOff(): { off: boolean; markOn: () => void } {
  const [off, setOff] = useState(() => permissionState() !== 'granted');

  useEffect(() => {
    let alive = true;
    const check = () => {
      if (permissionState() !== 'granted') {
        if (alive) {
          setOff(true);
        }
        return;
      }
      getPushState()
        .then((state) => {
          if (alive) {
            setOff(!state.subscribed);
          }
        })
        .catch(() => undefined);
    };
    check();
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        check();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const markOn = useCallback(() => setOff(false), []);
  return { off, markOn };
}
