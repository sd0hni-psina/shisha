import type { HallObject } from '../../api/types';
import { formatClock } from '../../domain/countdown';
import type { Task } from '../../domain/tasks';
import { ru } from '../../i18n/ru';

/** «Стол 15», «Барное место Б1», «Перегородка»: how a master calls an object. */
export function objectName(o: Pick<HallObject, 'kind' | 'label'>): string {
  return o.kind === 'partition' ? ru.map.partition : ru.hookah.objectName[o.kind](o.label);
}

/** Names of every object of the hall by id. */
export function objectNames(objects: HallObject[]): Record<string, string> {
  return Object.fromEntries(objects.map((o) => [o.id, objectName(o)]));
}

/** tech.md §7 v6: the time left as «мм:сс» before the deadline, «+мм:сс» after it. */
export function deadlineText(deadlineMs: number, nowMs: number): string {
  const left = deadlineMs - nowMs;
  return left < 0 ? ru.map.overdueSign + formatClock(left) : formatClock(left);
}

export function taskTitle(task: Task): string {
  return task.title !== '' ? task.title : ru.hookah.expiredTask;
}
