import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { ru } from '../../i18n/ru';
import { useMeStore } from '../../store/me';
import { pickHall, storeSelectedHall } from '../../store/prefs';
import { AppBar, EmptyState, IconButton, Screen, Spinner } from '../../ui';
import { Editor } from './Editor';
import { HallsSheet } from './HallsSheet';
import styles from './LayoutEditor.module.css';

const t = ru.layout;

/**
 * /settings/layout (tech.md §12 v5): owner and admin only, the picked hall or the first one. Each hall
 * gets a fresh editor, so switching halls never carries a draft over.
 */
export default function LayoutEditorScreen() {
  const navigate = useNavigate();
  const status = useMeStore((s) => s.status);
  const me = useMeStore((s) => s.me);
  const load = useMeStore((s) => s.load);
  const [hallId, setHallId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (status === 'idle') {
      void load();
    }
  }, [status, load]);

  if (status !== 'ready' || me === null) {
    return (
      <Screen>
        <div className={styles.center}>{status === 'error' ? <EmptyState icon="alert" title={ru.profile.errorTitle} message={ru.profile.offline} actionTitle={ru.profile.retry} onAction={() => void load()} /> : <Spinner size={32} />}</div>
      </Screen>
    );
  }

  const back = <IconButton icon="back" onClick={() => void navigate('/')} ariaLabel={t.back} />;
  if (me.staff.role !== 'owner' && me.staff.role !== 'admin') {
    return (
      <Screen>
        <AppBar title={t.title} left={back} />
        <EmptyState icon="alert" title={t.forbidden.title} message={t.forbidden.message} actionTitle={t.forbidden.action} onAction={() => void navigate('/')} />
      </Screen>
    );
  }

  const hall = me.halls.find((h) => h.id === hallId) ?? pickHall(me.halls);
  const open = (id: string) => {
    storeSelectedHall(id);
    setHallId(id);
  };

  if (hall === undefined) {
    return (
      <Screen>
        <AppBar title={t.title} left={back} />
        <EmptyState icon="grid" title={t.noHalls.title} message={t.noHalls.message} actionTitle={t.noHalls.action} onAction={() => setCreating(true)} />
        <HallsSheet open={creating} onClose={() => setCreating(false)} halls={me.halls} current={null} dirty={false} onOpen={open} startWithCreate />
      </Screen>
    );
  }

  return <Editor key={hall.id} hall={hall} halls={me.halls} onOpenHall={open} />;
}
