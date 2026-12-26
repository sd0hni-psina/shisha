import { useCallback, useState } from 'react';
import { useNavigate, useParams } from 'react-router';

import { ru } from '../../i18n/ru';
import { useHallStore } from '../../store/hall';
import { useMeStore } from '../../store/me';
import { selectHall } from '../../store/selectors';
import { Chip, HallMap, MiniMap, Screen, Spinner, Stat, TaskCard, zoomFactor, type MapViewport } from '../../ui';
import { useTaskActions } from '../hookah/actions';
import { useOffline } from '../offline/offline';
import { ObjectSheet } from '../hookah/ObjectSheet';
import { useStationMode } from '../station/station';
import { deadlineText, taskTitle } from './format';
import { HallBar, HallTabs } from './HallBar';
import { TaskList } from './TaskList';
import { useHallView, type HallView } from './useHallView';
import { useLandscape } from './useLandscape';
import styles from './HallScreen.module.css';

const t = ru.hall;

/**
 * /hall/:hallId and /hall/:hallId/object/:objectId (tech.md §12 v6). Portrait: the task strip over the
 * map and the tab bar. Landscape: the whole field on the left, counters and tasks on the right. The
 * object route opens its sheet over either.
 */
export default function HallScreen() {
  const { hallId = '', objectId } = useParams();
  const navigate = useNavigate();
  const landscape = useLandscape();
  const hall = useHallStore(selectHall);
  const view = useHallView();
  const shown = hall?.id === hallId ? hall : null;

  const open = (id: string) => void navigate(`/hall/${hallId}/object/${id}`);
  // tech.md §17 slice 3: a tap on a partition does nothing; the service refuses it anyway.
  const onObjectTap = (id: string) => {
    if (view.objects.some((o) => o.id === id && o.kind !== 'partition')) {
      open(id);
    }
  };
  const closeSheet = useCallback(() => void navigate(`/hall/${hallId}`), [navigate, hallId]);

  let body;
  if (shown === null) {
    body = (
      <div className={styles.center}>
        <Spinner size={32} />
      </div>
    );
  } else if (landscape) {
    body = <Landscape view={view} fieldW={shown.field_w} fieldH={shown.field_h} onObjectTap={onObjectTap} onOpen={open} />;
  } else {
    body = <Portrait view={view} fieldW={shown.field_w} fieldH={shown.field_h} onObjectTap={onObjectTap} onOpen={open} />;
  }

  return (
    <Screen>
      <HallBar hallId={hallId} view="hall" landscape={landscape} />
      {body}
      {!landscape && <HallTabs hallId={hallId} view="hall" count={view.tasks.length} />}
      {objectId !== undefined && <ObjectSheet hallId={hallId} objectId={objectId} onClose={closeSheet} />}
    </Screen>
  );
}

type LayoutProps = {
  view: HallView;
  fieldW: number;
  fieldH: number;
  onObjectTap: (id: string) => void;
  onOpen: (objectId: string) => void;
};

function Portrait({ view, fieldW, fieldH, onObjectTap, onOpen }: LayoutProps) {
  const [viewport, setViewport] = useState<MapViewport | null>(null);
  const actions = useTaskActions();
  const offline = useOffline();
  const station = useStationMode();
  // tech.md §12 v13 (P10): an unconfirmed master reads the hall as usual, but takes no action on it.
  const confirmed = useMeStore((s) => s.me?.staff.confirmed ?? false);
  return (
    <div className={styles.body}>
      <h2 className={styles.label}>{t.attention}</h2>
      {view.tasks.length === 0 ? (
        <p className={styles.empty}>{t.noTasks}</p>
      ) : (
        <div className={styles.strip}>
          {view.tasks.map((task) => {
            const eventId = task.eventId;
            // tech.md §12 v7: «Беру» on a task nobody took, the taker's name on one somebody did.
            const claim = confirmed && eventId !== null && task.claimedBy === null ? () => actions.claim(eventId) : undefined;
            // tech.md §12 v12 (P5): a task the current master claimed gets «Выполнено» instead of their own name.
            const confirm = confirmed && eventId !== null && task.claimedByMe && task.confirmable ? () => actions.confirm(eventId) : undefined;
            return (
              <TaskCard
                key={task.key}
                objectLabel={view.names[task.objectId] ?? ''}
                title={taskTitle(task)}
                timeText={deadlineText(task.deadlineMs, view.now)}
                tone={task.tone}
                claimedBy={task.claimedBy ?? undefined}
                claimedByMe={task.claimedByMe}
                onClaim={claim}
                claimDisabled={offline || (eventId !== null && actions.busy === `claim:${eventId}`)}
                onConfirm={confirm}
                confirmDisabled={offline || (eventId !== null && actions.busy === `confirm:${eventId}`)}
                big={station}
                onClick={() => onOpen(task.objectId)}
              />
            );
          })}
        </div>
      )}
      <div className={styles.map}>
        <HallMap
          objects={view.objects}
          statuses={view.statuses}
          badges={view.badges}
          fieldW={fieldW}
          fieldH={fieldH}
          onObjectTap={onObjectTap}
          onViewportChange={setViewport}
        />
        {viewport !== null && (
          <>
            <span className={styles.chip}>
              <Chip title={ru.layout.zoom(zoomFactor(viewport, fieldW, fieldH))} icon="pinch" />
            </span>
            <span className={styles.mini}>
              <MiniMap objects={view.objects} fieldW={fieldW} fieldH={fieldH} viewport={viewport} />
            </span>
          </>
        )}
      </div>
    </div>
  );
}

function Landscape({ view, fieldW, fieldH, onObjectTap, onOpen }: LayoutProps) {
  const { stats } = view;
  return (
    <div className={styles.land}>
      <div className={styles.map}>
        <HallMap objects={view.objects} statuses={view.statuses} badges={view.badges} fieldW={fieldW} fieldH={fieldH} fit onObjectTap={onObjectTap} />
        <span className={styles.chip}>
          <Chip title={t.wholeField} icon="pinch" />
        </span>
      </div>
      <div className={styles.side}>
        <div className={styles.stats}>
          <Stat value={t.occupied(stats.occupied, stats.serviceable)} label={t.stats.occupied} />
          <Stat value={String(stats.soon)} label={t.stats.soon} tone="yellow" />
          <Stat value={String(stats.late)} label={t.stats.late} tone="red" />
        </div>
        {view.tasks.length === 0 && view.upcoming.length === 0 && view.missed.length === 0 ? (
          <p className={styles.empty}>{t.noTasks}</p>
        ) : (
          <TaskList tasks={view.tasks} upcoming={view.upcoming} missed={view.missed} names={view.names} now={view.now} onOpen={onOpen} />
        )}
      </div>
    </div>
  );
}
