import { useEffect } from 'react';

import { ApiError, errorText, NetworkError } from '../../api/errors';
import { ru } from '../../i18n/ru';
import { useMeStore } from '../../store/me';
import { AppBar, Card, EmptyState, Screen, Spinner } from '../../ui';
import { ConnectionPanel } from './ConnectionPanel';
import { PushPanel } from './PushPanel';
import styles from './ProfileScreen.module.css';

const t = ru.profile;

function errorMessage(err: Error | null): string {
  if (err instanceof ApiError) {
    return err.code === 'unauthorized' ? t.noSession : errorText(err.code);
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

  useEffect(() => {
    if (status === 'idle') {
      void load();
    }
  }, [status, load]);

  const firstHall = me?.halls[0];

  return (
    <Screen scroll>
      <AppBar title={t.title} subtitle={me?.venue.name} />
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
                <dt>{t.joinCode}</dt>
                <dd className={styles.mono}>{me.venue.join_code}</dd>
                <dt>{t.theme}</dt>
                <dd>{t.themes[me.staff.theme]}</dd>
              </dl>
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
            <PushPanel />
            {firstHall !== undefined && <ConnectionPanel hallId={firstHall.id} />}
          </>
        )}
      </div>
    </Screen>
  );
}
