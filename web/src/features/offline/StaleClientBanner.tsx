import { ru } from '../../i18n/ru';
import { Toast } from '../../ui';
import styles from './OfflineBanner.module.css';

/**
 * «Доступно обновление» in the same spot as «Нет связи» (tech.md §9 v12, T17): the socket is fine,
 * this build just failed to parse a message the server sent. Showing «Нет связи» there would send
 * the master looking for a Wi-Fi problem that does not exist.
 */
export function StaleClientBanner({ show }: { show: boolean }) {
  if (!show) {
    return null;
  }
  return (
    <div className={styles.banner}>
      <Toast message={ru.staleClient.banner} tone="yellow" />
    </div>
  );
}
