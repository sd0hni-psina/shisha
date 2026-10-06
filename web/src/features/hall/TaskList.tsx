import type { Task } from '../../domain/tasks';
import { formatClock } from '../../domain/countdown';
import { ru } from '../../i18n/ru';
import { Card, TaskRow } from '../../ui';
import { deadlineText, taskTitle } from './format';
import styles from './HallScreen.module.css';

type Props = {
  tasks: Task[];
  upcoming: Task[];
  names: Record<string, string>;
  now: number;
  onOpen: (objectId: string) => void;
};

/** «Требуют внимания» and «Дальше» as rows (tech.md §12 v6): /hall/:hallId/tasks and the landscape side. */
export function TaskList({ tasks, upcoming, names, now, onOpen }: Props) {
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
                onClick={() => onOpen(task.objectId)}
              />
            ))}
          </Card>
        </section>
      )}
    </>
  );
}
