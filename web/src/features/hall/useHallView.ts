import { useMemo } from 'react';

import { hallStats, hallTasks, objectCaption, objectStatuses, upcomingTasks } from '../../domain/tasks';
import { ru } from '../../i18n/ru';
import { useHallStore } from '../../store/hall';
import { selectHookahs, selectObjects } from '../../store/selectors';
import { useServerSecond } from '../../ui';
import { objectNames } from './format';

/**
 * Everything the hall screens show, recomputed on every server second (tech.md §12 v6): a deadline
 * turns an object yellow or red without a message from the server.
 */
export function useHallView() {
  const now = useServerSecond();
  const objects = useHallStore(selectObjects);
  const hookahs = useHallStore(selectHookahs);
  return useMemo(() => {
    const tasks = hallTasks(objects, hookahs, now);
    const badges: Record<string, string> = {};
    for (const h of hookahs) {
      const c = objectCaption(h, now);
      badges[h.object_id] = ru.hall.caption(c.minutes, c.overdue);
    }
    return {
      now,
      objects,
      hookahs,
      tasks,
      upcoming: upcomingTasks(objects, hookahs, tasks),
      stats: hallStats(objects, hookahs, now),
      statuses: objectStatuses(hookahs, now),
      badges,
      names: objectNames(objects),
    };
  }, [objects, hookahs, now]);
}

export type HallView = ReturnType<typeof useHallView>;
