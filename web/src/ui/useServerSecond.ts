import { useEffect, useState } from 'react';

import { serverNow } from '../ws/clock';

/**
 * Server time in ms, re-read at every whole server second. Timers tick on the server's second
 * boundary, so two phones show the same digits at the same moment whatever their own clocks say.
 */
export function useServerSecond(): number {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => {
        setNow(serverNow());
        schedule();
      }, 1000 - (serverNow() % 1000));
    };
    schedule();
    return () => clearTimeout(timer);
  }, []);
  return now;
}
