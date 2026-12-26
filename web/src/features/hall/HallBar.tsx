import { useState } from 'react';
import { useNavigate } from 'react-router';

import { endShift, startShift } from '../../api/endpoints';
import type { Shift } from '../../api/types';
import { clockTime } from '../../domain/countdown';
import { missedCount } from '../../domain/tasks';
import { ru } from '../../i18n/ru';
import { enablePush } from '../../push/sync';
import { useHallStore } from '../../store/hall';
import { useMeStore } from '../../store/me';
import { selectConnection, selectHall, selectHookahs, selectStaleClient } from '../../store/selectors';
import { pushApi } from '../../store/session';
import { AppBar, Badge, ConfirmDialog, IconButton, SegmentedControl, TabBar, type IconName, type Tone } from '../../ui';
import type { WsStatus } from '../../ws/client';
import { failureNotice } from '../hookah/actions';
import { OfflineBanner } from '../offline/OfflineBanner';
import { useOffline } from '../offline/offline';
import { PushOffBanner } from '../offline/PushOffBanner';
import { PendingBanner, StartShiftBanner } from '../offline/ShiftBanners';
import { StaleClientBanner } from '../offline/StaleClientBanner';
import styles from './HallBar.module.css';
import { HallPicker } from './HallPicker';
import { useNotice } from './notice';
import { usePushOff } from './usePushOff';

const t = ru.hall;

const CONNECTION: Record<WsStatus, { tone: Tone; icon: IconName }> = {
  open: { tone: 'green', icon: 'check' },
  connecting: { tone: 'yellow', icon: 'clock' },
  closed: { tone: 'red', icon: 'alert' },
};

export type HallViewName = 'hall' | 'tasks';

/**
 * The bar of the hall screens: hall and venue, connection while it is not open, the open shift, «Планировка» for owner and admin, «Профиль».
 * In landscape the «Зал»/«Задачи» switch moves here from the tab bar (tech.md §12 v6). With two halls or
 * more the hall name opens the halls (tech.md §12 v8). Whatever needs a sentence or a button is a banner
 * right under the bar, one at a time, so the bar keeps room for the hall name (tech.md §12 v15).
 */
export function HallBar({ hallId, view, landscape }: { hallId: string; view: HallViewName; landscape: boolean }) {
  const navigate = useNavigate();
  const connection = useHallStore(selectConnection);
  const hall = useHallStore(selectHall);
  const hookahs = useHallStore(selectHookahs);
  const me = useMeStore((s) => s.me);
  const setShift = useMeStore((s) => s.setShift);
  const show = useNotice((s) => s.show);
  const role = me?.staff.role;
  const editsLayout = role === 'owner' || role === 'admin';
  const shiftRole = role === 'master' || role === 'admin';
  const status = CONNECTION[connection];
  const offline = useOffline();
  const staleClient = useHallStore(selectStaleClient);
  const { off: pushOff, markOn } = usePushOff();
  const [picking, setPicking] = useState(false);
  const [ending, setEnding] = useState(false);
  const [shiftBusy, setShiftBusy] = useState(false);
  const switchable = (me?.halls.length ?? 0) > 1;
  const go = (v: HallViewName) => void navigate(v === 'hall' ? `/hall/${hallId}` : `/hall/${hallId}/tasks`);
  const missed = missedCount(hookahs);

  const runShift = async (call: () => Promise<Shift>) => {
    setShiftBusy(true);
    try {
      setShift(await call());
    } catch (err) {
      show(failureNotice(err, () => void runShift(call)));
    } finally {
      setShiftBusy(false);
    }
  };

  // Called straight from the tap: iOS shows the permission prompt only inside a gesture (tech.md §10).
  const turnPushOn = async () => {
    const outcome = await enablePush(pushApi, { prompt: true });
    if (outcome === 'subscribed') {
      markOn();
    } else if (outcome !== 'default') {
      // The profile card explains every other outcome, a permission denied in the settings above all.
      void navigate('/settings/profile');
    }
  };

  const staff = me?.staff;
  const pending = shiftRole && staff?.confirmed === false;
  const shiftClosed = shiftRole && staff?.confirmed === true && !staff.on_shift;
  const shiftSince =
    me !== null && shiftRole && me.staff.confirmed && me.staff.on_shift && me.staff.shift_started_at !== null
      ? clockTime(Date.parse(me.staff.shift_started_at), me.venue.timezone)
      : null;
  const missedBadge = missed > 0 && <Badge title={t.missed(missed)} tone="red" icon="alert" />;

  // One banner at a time, in the order of tech.md §12 v15.
  const banner = (() => {
    if (offline) {
      return 'offline';
    }
    if (shiftClosed) {
      return 'shift';
    }
    if (staleClient) {
      return 'stale';
    }
    if (pending) {
      return 'pending';
    }
    return pushOff ? 'push' : null;
  })();

  return (
    <>
      <AppBar
        badge={
          <>
            {connection !== 'open' && <Badge title={ru.ws.status[connection]} tone={status.tone} icon={status.icon} />}
            {shiftSince !== null && <Badge title={t.shift.onSince(shiftSince)} tone="green" icon="check" onClick={() => setEnding(true)} />}
            {landscape && missedBadge}
          </>
        }
        title={hall?.id === hallId ? hall.name : ''}
        subtitle={landscape ? undefined : me?.venue.name}
        onTitleClick={switchable ? () => setPicking(true) : undefined}
        right={
          <>
            {landscape && (
              <SegmentedControl
                options={[
                  { value: 'hall', label: t.tabs.hall, icon: 'grid' },
                  { value: 'tasks', label: t.tabs.tasks, icon: 'list' },
                ]}
                value={view}
                onChange={go}
              />
            )}
            {editsLayout && <IconButton icon="settings" onClick={() => void navigate('/settings/layout')} ariaLabel={t.layout} />}
            <IconButton icon="user" onClick={() => void navigate('/settings/profile')} ariaLabel={t.profile} />
          </>
        }
      />
      <OfflineBanner show={banner === 'offline'} />
      <StartShiftBanner show={banner === 'shift'} onStart={() => !shiftBusy && void runShift(startShift)} />
      <StaleClientBanner show={banner === 'stale'} />
      <PendingBanner show={banner === 'pending'} />
      <PushOffBanner show={banner === 'push'} onTurnOn={() => void turnPushOn()} />
      {!landscape && missedBadge && <div className={styles.missed}>{missedBadge}</div>}
      <HallPicker open={picking} current={hallId} onClose={() => setPicking(false)} />
      <ConfirmDialog
        open={ending}
        title={t.shift.endTitle}
        message={t.shift.endMessage}
        confirmTitle={t.shift.endConfirm}
        onConfirm={() => {
          setEnding(false);
          void runShift(endShift);
        }}
        onCancel={() => setEnding(false)}
      />
    </>
  );
}

/** The portrait tab bar with the task counter (tech.md §12, §7 v6). */
export function HallTabs({ hallId, view, count }: { hallId: string; view: HallViewName; count: number }) {
  const navigate = useNavigate();
  return (
    <TabBar
      items={[
        { icon: 'grid', title: t.tabs.hall },
        { icon: 'list', title: t.tabs.tasks, badge: count },
      ]}
      value={view === 'hall' ? 0 : 1}
      onChange={(i) => void navigate(i === 0 ? `/hall/${hallId}` : `/hall/${hallId}/tasks`)}
    />
  );
}
