import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';

import type { TableStatus } from '../../api/types';
import { ru } from '../../i18n/ru';
import { useHallStore } from '../../store/hall';
import { useMeStore } from '../../store/me';
import { storeSelectedHall } from '../../store/prefs';
import { selectConnection, selectHall, selectHookahs, selectLastError, selectObjects } from '../../store/selectors';
import { AppBar, Badge, Chip, EmptyState, HallMap, IconButton, MiniMap, Screen, Spinner, zoomFactor, type IconName, type MapViewport, type Tone } from '../../ui';
import type { WsStatus } from '../../ws/client';
import styles from './HallScreen.module.css';

const t = ru.hall;

const CONNECTION: Record<WsStatus, { tone: Tone; icon: IconName }> = {
  open: { tone: 'green', icon: 'check' },
  connecting: { tone: 'yellow', icon: 'clock' },
  closed: { tone: 'red', icon: 'alert' },
};

const noop = () => undefined;

/**
 * /hall/:hallId of slice 2 (tech.md §12 v5): the live map of the hall, nothing else yet. Slice 3 adds
 * the task strip, the tab bar, the landscape layout and the object sheet.
 */
export default function HallScreen() {
  const { hallId = '' } = useParams();
  const navigate = useNavigate();
  const startHall = useHallStore((s) => s.startHall);
  const stopHall = useHallStore((s) => s.stopHall);
  const connection = useHallStore(selectConnection);
  const hall = useHallStore(selectHall);
  const objects = useHallStore(selectObjects);
  const hookahs = useHallStore(selectHookahs);
  const lastError = useHallStore(selectLastError);
  const me = useMeStore((s) => s.me);
  const meStatus = useMeStore((s) => s.status);
  const loadMe = useMeStore((s) => s.load);
  const [viewport, setViewport] = useState<MapViewport | null>(null);

  useEffect(() => {
    if (meStatus === 'idle') {
      void loadMe();
    }
  }, [meStatus, loadMe]);

  useEffect(() => {
    storeSelectedHall(hallId);
    startHall(hallId);
    return () => stopHall();
  }, [hallId, startHall, stopHall]);

  // The snapshot carries each hookah's status computed with its own plan (tech.md §12 v5).
  const statuses = useMemo(() => {
    const out: Record<string, TableStatus> = {};
    for (const h of hookahs) {
      out[h.object_id] = h.status;
    }
    return out;
  }, [hookahs]);

  const role = me?.staff.role;
  const editsLayout = role === 'owner' || role === 'admin';
  const status = CONNECTION[connection];
  const shown = hall?.id === hallId ? hall : null;

  // The hall is gone: "/" picks another one from a fresh GET /me.
  if (shown === null && lastError?.code === 'not_found') {
    return (
      <Screen>
        <EmptyState icon="alert" title={t.notFound.title} message={t.notFound.message} actionTitle={t.notFound.action} onAction={() => void loadMe().then(() => navigate('/'))} />
      </Screen>
    );
  }

  return (
    <Screen>
      <AppBar
        badge={<Badge title={ru.ws.status[connection]} tone={status.tone} icon={status.icon} />}
        title={shown?.name ?? ''}
        subtitle={me?.venue.name}
        right={
          <>
            {editsLayout && <IconButton icon="settings" onClick={() => void navigate('/settings/layout')} ariaLabel={t.layout} />}
            <IconButton icon="user" onClick={() => void navigate('/settings/profile')} ariaLabel={t.profile} />
          </>
        }
      />
      <div className={styles.body}>
        {shown === null ? (
          <div className={styles.center}>
            <Spinner size={32} />
          </div>
        ) : (
          <div className={styles.map}>
            <HallMap objects={objects} statuses={statuses} fieldW={shown.field_w} fieldH={shown.field_h} onObjectTap={noop} onViewportChange={setViewport} />
            {viewport !== null && (
              <>
                <span className={styles.chip}>
                  <Chip title={ru.layout.zoom(zoomFactor(viewport, shown.field_w, shown.field_h))} icon="pinch" />
                </span>
                <span className={styles.mini}>
                  <MiniMap objects={objects} fieldW={shown.field_w} fieldH={shown.field_h} viewport={viewport} />
                </span>
              </>
            )}
          </div>
        )}
      </div>
    </Screen>
  );
}
