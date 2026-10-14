import { useEffect } from 'react';
import { Outlet } from 'react-router';

import { useHallAlerts } from '../hall/alerts';
import { useNotice } from '../hall/notice';
import { Toast } from '../../ui';
import styles from './AppShell.module.css';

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
      <Toast message={notice.message} tone={notice.tone} actionTitle={notice.actionTitle} onAction={act === undefined ? undefined : () => (clear(), act())} />
    </div>
  );
}

/**
 * Root layout route (tech.md §10 v12, T9): the banner, sound, badge and notification cleanup of
 * useHallAlerts used to live inside the hall route and only worked there. They now wrap every
 * screen, so a push or a service.due of the active hall raises its banner while the master is on the
 * profile, the plan, staff or the layout editor too.
 */
export default function AppShell() {
  useHallAlerts();
  return (
    <>
      <Outlet />
      <NoticeHost />
    </>
  );
}
