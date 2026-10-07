import { useEffect } from 'react';
import { Outlet, useNavigate, useParams } from 'react-router';

import { ru } from '../../i18n/ru';
import { useHallStore } from '../../store/hall';
import { useMeStore } from '../../store/me';
import { storeSelectedHall } from '../../store/prefs';
import { selectHall, selectLastError } from '../../store/selectors';
import { EmptyState, Screen, Toast } from '../../ui';
import { OfflineContext, useHallOffline } from '../offline/offline';
import { useHallAlerts } from './alerts';
import { useNotice } from './notice';
import styles from './HallScreen.module.css';

const TOAST_MS = 4000;
// A toast with an action, such as a retry after a network error, stays long enough to be tapped.
const ACTION_TOAST_MS = 8000;

function NoticeHost() {
  const notice = useNotice((s) => s.notice);
  const clear = useNotice((s) => s.clear);
  useEffect(() => {
    if (notice === null) {
      return undefined;
    }
    const timer = setTimeout(clear, notice.onAction === undefined ? TOAST_MS : ACTION_TOAST_MS);
    return () => clearTimeout(timer);
  }, [notice, clear]);
  if (notice === null) {
    return null;
  }
  const act = notice.onAction;
  return (
    <div className={styles.toast}>
      <Toast
        message={notice.message}
        tone={notice.tone}
        actionTitle={notice.actionTitle}
        onAction={act === undefined ? undefined : () => (clear(), act())}
      />
    </div>
  );
}

/** Banners, sound, badge and notification cleanup; its own component, so its every-second render stays here. */
function HallAlerts({ hallId }: { hallId: string }) {
  useHallAlerts(hallId);
  return null;
}

/**
 * The hall route of tech.md §12 v6: it owns the WS connection and the store of /hall/:hallId and its
 * children, so moving between the map, the tasks and an object sheet, or turning the phone, never
 * reconnects or drops the state.
 */
export default function HallRoute() {
  const { hallId = '' } = useParams();
  const navigate = useNavigate();
  const startHall = useHallStore((s) => s.startHall);
  const stopHall = useHallStore((s) => s.stopHall);
  const hall = useHallStore(selectHall);
  const lastError = useHallStore(selectLastError);
  const meStatus = useMeStore((s) => s.status);
  // Computed once here, so the map, the lists and the sheet agree on when the link went down.
  const offline = useHallOffline();
  const loadMe = useMeStore((s) => s.load);

  useEffect(() => {
    if (meStatus === 'idle') {
      void loadMe();
    }
  }, [meStatus, loadMe]);

  useEffect(() => {
    storeSelectedHall(hallId);
    startHall(hallId);
  }, [hallId, startHall]);
  // The socket lives as long as the route, not the hall: a switch moves it to another room (tech.md §9 v8).
  useEffect(() => () => stopHall(), [stopHall]);

  // The hall is gone: "/" picks another one from a fresh GET /me.
  if (hall?.id !== hallId && lastError?.code === 'not_found') {
    const t = ru.hall.notFound;
    return (
      <Screen>
        <EmptyState icon="alert" title={t.title} message={t.message} actionTitle={t.action} onAction={() => void loadMe().then(() => navigate('/'))} />
      </Screen>
    );
  }
  return (
    <OfflineContext.Provider value={offline}>
      <Outlet />
      <NoticeHost />
      <HallAlerts hallId={hallId} />
    </OfflineContext.Provider>
  );
}
