import { useEffect, type ReactNode } from 'react';
import { Navigate } from 'react-router';

import { ru } from '../../i18n/ru';
import { useMeStore } from '../../store/me';
import { pickHall } from '../../store/prefs';
import { useSessionStore } from '../../store/session';
import { EmptyState, Screen, Spinner } from '../../ui';
import { isInstalled } from './installGate';
import styles from './Gate.module.css';

const t = ru.gate;

function Checking() {
  return (
    <Screen>
      <div className={styles.center} role="status">
        <Spinner size={32} />
        <span>{t.checking}</span>
      </div>
    </Screen>
  );
}

function Unreachable() {
  const start = useSessionStore((s) => s.start);
  return (
    <Screen>
      <EmptyState icon="wifi" title={t.unreachableTitle} message={t.unreachableMessage} actionTitle={t.retry} onAction={() => void start()} />
    </Screen>
  );
}

/**
 * With a session "/" opens the picked hall, or the first one (tech.md §12 v5). A venue without halls
 * and a failed GET /me land on the profile, which shows either and offers a retry.
 */
function HallEntry() {
  const status = useMeStore((s) => s.status);
  const me = useMeStore((s) => s.me);
  const load = useMeStore((s) => s.load);
  useEffect(() => {
    if (status === 'idle') {
      void load();
    }
  }, [status, load]);
  if (status === 'error') {
    return <Navigate to="/settings/profile" replace />;
  }
  if (status !== 'ready' || me === null) {
    return <Checking />;
  }
  const hall = pickHall(me.halls);
  return <Navigate to={hall === undefined ? '/settings/profile' : `/hall/${hall.id}`} replace />;
}

/**
 * "/" has no screen of its own (tech.md §12 v4, v5): a tab goes to /install, no session to /join, a
 * session to its hall.
 */
export function EntryRoute() {
  const status = useSessionStore((s) => s.status);
  if (!isInstalled()) {
    return <Navigate to="/install" replace />;
  }
  switch (status) {
    case 'checking':
      return <Checking />;
    case 'unreachable':
      return <Unreachable />;
    case 'anonymous':
      return <Navigate to="/join" replace />;
    case 'authenticated':
      return <HallEntry />;
  }
}

/** Screens of the login flow open only in the installed app; a tab is sent to /install. */
export function RequireInstalled({ children }: { children: ReactNode }) {
  return isInstalled() ? children : <Navigate to="/install" replace />;
}

/** Screens of a member: the installed app with a session, otherwise /install or /join. */
export function RequireSession({ children }: { children: ReactNode }) {
  const status = useSessionStore((s) => s.status);
  if (!isInstalled()) {
    return <Navigate to="/install" replace />;
  }
  switch (status) {
    case 'checking':
      return <Checking />;
    case 'unreachable':
      return <Unreachable />;
    case 'anonymous':
      return <Navigate to="/join" replace />;
    case 'authenticated':
      return children;
  }
}
