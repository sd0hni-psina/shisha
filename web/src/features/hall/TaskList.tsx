import type { Task } from '../../domain/tasks';
import { formatClock } from '../../domain/countdown';
import { ru } from '../../i18n/ru';
import { useMeStore } from '../../store/me';
import { useTaskActions } from '../hookah/actions';
import { useOffline } from '../offline/offline';
import { Badge, Button, Card, TaskRow } from '../../ui';
import { deadlineText, taskTitle } from './format';
import styles from './HallScreen.module.css';

type Props = {
  tasks: Task[];
  upcoming: Task[];
  missed: Task[];
  names: Record<string, string>;
  now: number;
  onOpen: (objectId: string) => void;
};

/** The taker of a task, tech.md §12 v7: the row stays one tap target that opens the object. */
function taker(task: Task) {
  return task.claimedBy === null ? undefined : <Badge title={task.claimedBy} tone="accent" icon="hand" />;
}

/** «Требуют внимания», «Дальше» и «Пропущено» as rows (tech.md §12 v6, v13): /hall/:hallId/tasks and the landscape side. */
export function TaskList({ tasks, upcoming, missed, names, now, onOpen }: Props) {
  const actions = useTaskActions();
  const offline = useOffline();
  // tech.md §12 v13 (P10): an unconfirmed master reads the list as usual, but «Выполнено» stays hidden.
  const confirmed = useMeStore((s) => s.me?.staff.confirmed ?? false);

  // tech.md §12 v12 (P5): a self-claimed confirmable task gets «Выполнено» in the same slot a name
  // badge would otherwise take. tech.md §12 v15: a task nobody took gets «Беру» there. Only «Требуют
  // внимания» calls this, so «Дальше» and «Пропущено» carry no buttons.
  const right = (task: Task) => {
    if (confirmed && task.claimedByMe && task.confirmable && task.eventId !== null) {
      const eventId = task.eventId;
      return (
        <span onClick={(e) => e.stopPropagation()}>
          <Button
            title={ru.hookah.confirm}
            onClick={() => actions.confirm(eventId)}
            variant="ghost"
            size="sm"
            icon="check"
            disabled={offline || actions.busy === `confirm:${eventId}`}
          />
        </span>
      );
    }
    if (confirmed && task.claimedBy === null && task.eventId !== null) {
      const eventId = task.eventId;
      return (
        <span onClick={(e) => e.stopPropagation()}>
          <Button
            title={ru.ui.claim}
            onClick={() => actions.claim(eventId)}
            variant="ghost"
            size="sm"
            icon="hand"
            disabled={offline || actions.busy === `claim:${eventId}`}
          />
        </span>
      );
    }
    return taker(task);
  };

  return (
    <>
      {tasks.length > 0 && (
        <section className={styles.group}>
          <h2 className={styles.label}>{ru.tasks.attention}</h2>
          <Card>
            {tasks.map((task) => (
              <TaskRow
                key={task.key}
                objectLabel={names[task.objectId] ?? ''}
                title={taskTitle(task)}
                timeText={deadlineText(task.deadlineMs, now)}
                tone={task.tone}
                right={right(task)}
                onClick={() => onOpen(task.objectId)}
              />
            ))}
          </Card>
        </section>
      )}
      {upcoming.length > 0 && (
        <section className={styles.group}>
          <h2 className={styles.label}>{ru.tasks.next}</h2>
          <Card>
            {upcoming.map((task) => (
              <TaskRow
                key={task.key}
                objectLabel={names[task.objectId] ?? ''}
                title={taskTitle(task)}
                timeText={formatClock(Math.max(0, task.deadlineMs - now))}
                tone={task.tone}
                right={taker(task)}
                onClick={() => onOpen(task.objectId)}
              />
            ))}
          </Card>
        </section>
      )}
      {missed.length > 0 && (
        <section className={styles.group}>
          <h2 className={styles.label}>{ru.tasks.missed}</h2>
          <Card>
            {missed.map((task) => (
              <TaskRow
                key={task.key}
                objectLabel={names[task.objectId] ?? ''}
                title={taskTitle(task)}
                timeText={deadlineText(task.deadlineMs, now)}
                tone={task.tone}
                onClick={() => onOpen(task.objectId)}
              />
            ))}
          </Card>
        </section>
      )}
    </>
  );
}
