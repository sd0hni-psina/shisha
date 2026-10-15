import { useEffect } from 'react';
import { Outlet, useNavigate, useParams } from 'react-router';

import { ru } from '../../i18n/ru';
import { useHallStore } from '../../store/hall';
import { useMeStore } from '../../store/me';
import { storeSelectedHall } from '../../store/prefs';
import { selectHall, selectLastError } from '../../store/selectors';
import { EmptyState, Screen } from '../../ui';
import { OfflineContext, useHallOffline } from '../offline/offline';

/**
 * The hall route of tech.md §12 v6: the map, the tasks and an object sheet live inside, so moving
 * between them, or turning the phone, never drops state.
 *
 * The socket and its store live at the app level, not here, as long as there is a session (tech.md
 * §9 v12, T26): this route only points startHall at its own hall_id and never stops it, so leaving
 * for a settings screen and coming back does not pay for a new handshake and a spinner. The banner,
 * sound and badge of useHallAlerts moved to the root layout with it (T9): they used to work only
 * while this route was mounted.
 */
export default function HallRoute() {
  const { hallId = '' } = useParams();
  const navigate = useNavigate();
  const startHall = useHallStore((s) => s.startHall);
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
    </OfflineContext.Provider>
  );
}
