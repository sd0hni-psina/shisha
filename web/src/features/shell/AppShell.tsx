import { useEffect } from 'react';
import { Outlet, useNavigate } from 'react-router';

import { onNavigateMessage } from '../../push/notifications';
import { Toast } from '../../ui';
import { useHallAlerts } from '../hall/alerts';
import { useNotice } from '../hall/notice';
import { UpdatePrompt } from '../update/UpdatePrompt';
import styles from './AppShell.module.css';

const TOAST_MS = 4000;
// A toast with an action, such as a retry after a network error, stays long enough to be tapped.
const ACTION_TOAST_MS = 8000;

function NoticeHost() {
  const notice = useNotice((s) => s.notice);
  const clear = useNotice((s) => s.clear);
  useEffect(() => {
    if (notice === null || notice.sticky === true) {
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
 * profile, the plan, staff or the layout editor too. UpdatePrompt lives here too (tech.md §12 v12,
 * T20), for the same reason: its floating badge belongs over every screen, not a route of its own.
 */
export default function AppShell() {
  const navigate = useNavigate();
  useHallAlerts();

  // tech.md §10 v12 (T15): a tap on a notification moves the open app through its own router instead
  // of a document reload, which would drop the in-memory access token.
  useEffect(
    () =>
      onNavigateMessage((url) => {
        try {
          const target = new URL(url);
          void navigate(target.pathname + target.search);
        } catch {
          // Not a URL this build sent itself; nothing sensible to do with it.
        }
      }),
    [navigate],
  );

  return (
    <>
      <Outlet />
      <NoticeHost />
      <UpdatePrompt />
    </>
  );
}
