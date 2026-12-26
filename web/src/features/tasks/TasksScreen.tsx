import { useNavigate, useParams } from 'react-router';

import { ru } from '../../i18n/ru';
import { useHallStore } from '../../store/hall';
import { selectHall } from '../../store/selectors';
import { EmptyState, Screen, Spinner } from '../../ui';
import { HallBar, HallTabs } from '../hall/HallBar';
import { TaskList } from '../hall/TaskList';
import { useHallView } from '../hall/useHallView';
import { useLandscape } from '../hall/useLandscape';
import styles from './TasksScreen.module.css';

/** /hall/:hallId/tasks (tech.md §12 v6): every task of the hall by urgency, then «Дальше». */
export default function TasksScreen() {
  const { hallId = '' } = useParams();
  const navigate = useNavigate();
  const landscape = useLandscape();
  const view = useHallView();
  // Before the snapshot of this hall there is nothing to count: «Задач нет» would be a guess.
  const loaded = useHallStore(selectHall)?.id === hallId;
  const empty = view.tasks.length === 0 && view.upcoming.length === 0 && view.missed.length === 0;
  return (
    <Screen>
      <HallBar hallId={hallId} view="tasks" landscape={landscape} />
      <div className={styles.list}>
        {!loaded ? (
          <div className={styles.center}>
            <Spinner size={32} />
          </div>
        ) : empty ? (
          <EmptyState icon="list" title={ru.tasks.empty.title} message={ru.tasks.empty.message} />
        ) : (
          <TaskList
            tasks={view.tasks}
            upcoming={view.upcoming}
            missed={view.missed}
            names={view.names}
            now={view.now}
            onOpen={(objectId) => void navigate(`/hall/${hallId}/object/${objectId}`)}
          />
        )}
      </div>
      {!landscape && <HallTabs hallId={hallId} view="tasks" count={view.tasks.length} />}
    </Screen>
  );
}
