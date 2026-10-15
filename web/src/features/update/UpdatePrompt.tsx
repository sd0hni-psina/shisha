import { useEffect } from 'react';

import { isRequestInFlight } from '../../api/client';
import { ru } from '../../i18n/ru';
import { applyUpdate } from '../../push/registration';
import { Badge, Button, isAnySheetOpen, Sheet } from '../../ui';
import { useUpdateStore } from './updateStore';
import styles from './UpdatePrompt.module.css';

const t = ru.pwa.update;

/**
 * "Доступна новая версия" (tech.md §12 v12, T20). The new service worker already controls the page;
 * only a reload runs the new build. It no longer pops up on its own: on the first return from the
 * background with no Sheet open anywhere and no request in flight, it applies itself without asking.
 * Otherwise a small floating badge waits, and only a tap on it opens this Sheet.
 */
export function UpdatePrompt() {
  const ready = useUpdateStore((s) => s.ready);
  const expanded = useUpdateStore((s) => s.expanded);
  const open = useUpdateStore((s) => s.open);
  const dismiss = useUpdateStore((s) => s.dismiss);

  useEffect(() => {
    if (!ready) {
      return undefined;
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible' && !isAnySheetOpen() && !isRequestInFlight()) {
        applyUpdate();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [ready]);

  return (
    <>
      {ready && !expanded && (
        <div className={styles.badge}>
          <Badge title={t.badge} tone="accent" onClick={open} />
        </div>
      )}
      <Sheet
        open={expanded}
        onClose={dismiss}
        title={t.title}
        footer={
          <>
            <Button title={t.apply} onClick={applyUpdate} variant="pri" size="lg" icon="check" />
            <Button title={t.later} onClick={dismiss} variant="ghost" size="md" />
          </>
        }
      >
        <p className={styles.message}>{t.message}</p>
      </Sheet>
    </>
  );
}
