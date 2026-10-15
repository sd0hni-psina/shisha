import { useState } from 'react';
import { useNavigate } from 'react-router';

import { ru } from '../../i18n/ru';
import { useHallStore } from '../../store/hall';
import { useMeStore } from '../../store/me';
import { selectConnection, selectHall, selectStaleClient } from '../../store/selectors';
import { AppBar, Badge, IconButton, SegmentedControl, TabBar, type IconName, type Tone } from '../../ui';
import type { WsStatus } from '../../ws/client';
import { OfflineBanner } from '../offline/OfflineBanner';
import { useOffline } from '../offline/offline';
import { PushOffBanner } from '../offline/PushOffBanner';
import { StaleClientBanner } from '../offline/StaleClientBanner';
import { HallPicker } from './HallPicker';
import { usePushOff } from './usePushOff';

const t = ru.hall;

const CONNECTION: Record<WsStatus, { tone: Tone; icon: IconName }> = {
  open: { tone: 'green', icon: 'check' },
  connecting: { tone: 'yellow', icon: 'clock' },
  closed: { tone: 'red', icon: 'alert' },
};

export type HallViewName = 'hall' | 'tasks';

/**
 * The bar of the hall screens: connection, hall and venue, «Планировка» for owner and admin, «Профиль».
 * In landscape the «Зал»/«Задачи» switch moves here from the tab bar (tech.md §12 v6). With two halls or
 * more the hall name opens the halls (tech.md §12 v8); the «Нет связи» banner sits right under the bar.
 */
export function HallBar({ hallId, view, landscape }: { hallId: string; view: HallViewName; landscape: boolean }) {
  const navigate = useNavigate();
  const connection = useHallStore(selectConnection);
  const hall = useHallStore(selectHall);
  const me = useMeStore((s) => s.me);
  const role = me?.staff.role;
  const editsLayout = role === 'owner' || role === 'admin';
  const status = CONNECTION[connection];
  const offline = useOffline();
  const staleClient = useHallStore(selectStaleClient);
  const pushOff = usePushOff();
  const [picking, setPicking] = useState(false);
  const switchable = (me?.halls.length ?? 0) > 1;
  const go = (v: HallViewName) => void navigate(v === 'hall' ? `/hall/${hallId}` : `/hall/${hallId}/tasks`);
  return (
    <>
      <AppBar
        badge={<Badge title={ru.ws.status[connection]} tone={status.tone} icon={status.icon} />}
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
      <OfflineBanner show={offline} />
      {/* tech.md §9 v12, T17: shown instead of «Нет связи» when the socket is fine but the build is stale. */}
      <StaleClientBanner show={!offline && staleClient} />
      {/* tech.md §10 v12, T11: lowest priority of the three, only once the other two are ruled out. */}
      <PushOffBanner show={!offline && !staleClient && pushOff} />
      <HallPicker open={picking} current={hallId} onClose={() => setPicking(false)} />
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
