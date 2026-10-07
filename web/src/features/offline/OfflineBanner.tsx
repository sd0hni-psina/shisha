import { ru } from '../../i18n/ru';
import { Toast } from '../../ui';
import styles from './OfflineBanner.module.css';

/** «Нет связи» under the bar, in the flow of the screen (tech.md §12 v8). */
export function OfflineBanner({ show }: { show: boolean }) {
  if (!show) {
    return null;
  }
  return (
    <div className={styles.banner}>
      <Toast message={ru.offline.banner} tone="red" />
    </div>
  );
}
