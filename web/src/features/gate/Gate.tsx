import type { ReactNode } from 'react';
import { Navigate } from 'react-router';

import { ru } from '../../i18n/ru';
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
 * "/" has no screen of its own (tech.md §12 v4): a tab goes to /install, no session to /join, a session
 * to the profile until slice 3 brings the hall.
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
      return <Navigate to="/settings/profile" replace />;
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
