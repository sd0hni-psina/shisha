import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { ApiError, errorText, NetworkError } from '../../api/errors';
import type { Theme } from '../../api/types';
import { ru } from '../../i18n/ru';
import { useMeStore } from '../../store/me';
import { pickHall } from '../../store/prefs';
import { useSessionStore } from '../../store/session';
import { AppBar, Button, Card, EmptyState, IconButton, Screen, SegmentedControl, Spinner } from '../../ui';
import { OfflineBanner } from '../offline/OfflineBanner';
import { useBrowserOffline } from '../offline/offline';
import { setStationMode, useStationMode } from '../station/station';
import { ConnectionPanel } from './ConnectionPanel';
import { PushPanel } from './PushPanel';
import styles from './ProfileScreen.module.css';

const t = ru.profile;

function errorMessage(err: Error | null): string {
  if (err instanceof ApiError) {
    return errorText(err.code);
  }
  if (err instanceof NetworkError) {
    return t.offline;
  }
  return errorText('internal');
}

/**
 * /settings/profile, the reference screen of the GET /me vertical (CLAUDE.md §4): the store loads,
 * selectors read, the screen is built only from src/ui.
 */
export default function ProfileScreen() {
  const status = useMeStore((s) => s.status);
  const me = useMeStore((s) => s.me);
  const error = useMeStore((s) => s.error);
  const load = useMeStore((s) => s.load);
  const setTheme = useMeStore((s) => s.setTheme);
  const logout = useSessionStore((s) => s.logout);
  const [notice, setNotice] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const offline = useBrowserOffline();
  const station = useStationMode();

  useEffect(() => {
    if (status === 'idle') {
      void load();
    }
  }, [status, load]);

  // The hall picked on /join or opened last, or the first one.
  const hall = me === null ? undefined : pickHall(me.halls);
  const navigate = useNavigate();
  const editsLayout = me?.staff.role === 'owner' || me?.staff.role === 'admin';
  // tech.md §12 v12 (T32): admin and master see no trace of the block, not only its buttons.
  const isOwner = me?.staff.role === 'owner';

  const themes: { value: Theme; label: string }[] = [
    { value: 'dark', label: t.themes.dark },
    { value: 'light', label: t.themes.light },
  ];
  const stationStates: { value: 'on' | 'off'; label: string }[] = [
    { value: 'on', label: t.stationStates.on },
    { value: 'off', label: t.stationStates.off },
  ];

  const changeTheme = (theme: Theme) => {
    setNotice(null);
    setTheme(theme).catch((err: unknown) => setNotice(err instanceof ApiError ? errorText(err.code) : t.themeFailed));
  };

  const leave = async () => {
    setLeaving(true);
    setNotice(null);
    try {
      // The session guard sends the screen to /join once the session is gone.
      await logout();
    } catch {
      setNotice(t.logoutFailed);
      setLeaving(false);
    }
  };

  return (
    <Screen scroll>
      <AppBar title={t.title} subtitle={me?.venue.name} left={<IconButton icon="back" onClick={() => void navigate('/')} ariaLabel={t.back} />} />
      <OfflineBanner show={offline} />
      <div className={styles.body}>
        {(status === 'idle' || status === 'loading') && (
          <div className={styles.center}>
            <Spinner size={32} />
          </div>
        )}
        {status === 'error' && (
          <EmptyState icon="alert" title={t.errorTitle} message={errorMessage(error)} actionTitle={t.retry} onAction={() => void load()} />
        )}
        {status === 'ready' && me !== null && (
          <>
            <Card>
              <dl className={styles.facts}>
                <dt>{t.name}</dt>
                <dd>{me.staff.display_name}</dd>
                <dt>{t.role}</dt>
                <dd>{t.roles[me.staff.role]}</dd>
                <dt>{t.venue}</dt>
                <dd>{me.venue.name}</dd>
                {me.staff.role !== 'master' && (
                  <>
                    <dt>{t.joinCode}</dt>
                    <dd className={styles.mono}>{me.venue.join_code}</dd>
                  </>
                )}
              </dl>
            </Card>
            <Card>
              <div className={styles.theme}>
                <h2 className={styles.heading}>{t.theme}</h2>
                <SegmentedControl options={themes} value={me.staff.theme} onChange={changeTheme} />
              </div>
            </Card>
            <Card>
              <div className={styles.station}>
                <div className={styles.stationRow}>
                  <h2 className={styles.heading}>{t.station}</h2>
                  <SegmentedControl options={stationStates} value={station ? 'on' : 'off'} onChange={(v) => setStationMode(v === 'on')} />
                </div>
                <p className={styles.hint}>{t.stationHint}</p>
              </div>
            </Card>
            <Card>
              <div className={styles.halls}>
                <h2 className={styles.heading}>{t.halls}</h2>
                <ul className={styles.list}>
                  {me.halls.map((h) => (
                    <li key={h.id} className={styles.hall}>
                      <span>{h.name}</span>
                      <span className={styles.mono}>{t.hallSize(h.field_w, h.field_h)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </Card>
            {editsLayout && (
              <>
                <Button title={t.layout} onClick={() => void navigate('/settings/layout')} variant="sec" size="md" icon="grid" />
                <Button title={t.plan} onClick={() => void navigate('/settings/plan')} variant="sec" size="md" icon="clock" />
                <Button title={t.staff} onClick={() => void navigate('/settings/staff')} variant="sec" size="md" icon="user" />
              </>
            )}
            <PushPanel timeZone={me.venue.timezone} />
            {isOwner && hall !== undefined && (
              <section className={styles.diagnostics}>
                <h2 className={styles.heading}>{t.diagnostics}</h2>
                <ConnectionPanel hallId={hall.id} />
              </section>
            )}
            {notice !== null && (
              <p className={styles.notice} role="alert">
                {notice}
              </p>
            )}
            <Button title={t.logout} onClick={() => void leave()} variant="gdan" size="md" icon="door" loading={leaving} />
          </>
        )}
      </div>
    </Screen>
  );
}
