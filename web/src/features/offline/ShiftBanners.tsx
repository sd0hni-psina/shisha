import { ru } from '../../i18n/ru';
import { Toast } from '../../ui';
import styles from './OfflineBanner.module.css';

/** tech.md §12 v15 (P2): pushes reach only people on shift, so a forgotten start must not be missable. */
export function StartShiftBanner({ show, onStart }: { show: boolean; onStart: () => void }) {
  if (!show) {
    return null;
  }
  return (
    <div className={styles.banner}>
      <Toast message={ru.hall.shift.notStarted} tone="yellow" actionTitle={ru.hall.shift.start} onAction={onStart} />
    </div>
  );
}

/** tech.md §12 v15 (P10): says why the hall offers no actions yet. */
export function PendingBanner({ show }: { show: boolean }) {
  if (!show) {
    return null;
  }
  return (
    <div className={styles.banner}>
      <Toast message={ru.hall.shift.pending} tone="neutral" />
    </div>
  );
}
