import { ru } from '../../i18n/ru';
import { applyUpdate } from '../../push/registration';
import { Button, Sheet } from '../../ui';
import { useUpdateStore } from './updateStore';
import styles from './UpdatePrompt.module.css';

const t = ru.pwa.update;

/**
 * "Доступна новая версия" (tech.md §12). The new service worker already controls the page; only a
 * reload runs the new build, and the master picks the moment so a tap in progress is not lost.
 */
export function UpdatePrompt() {
  const ready = useUpdateStore((s) => s.ready);
  const dismissed = useUpdateStore((s) => s.dismissed);
  const dismiss = useUpdateStore((s) => s.dismiss);
  return (
    <Sheet
      open={ready && !dismissed}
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
  );
}
