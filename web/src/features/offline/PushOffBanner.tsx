import { ru } from '../../i18n/ru';
import { Toast } from '../../ui';
import styles from './OfflineBanner.module.css';

/**
 * «Пуши выключены» in the same spot as «Нет связи» (tech.md §10 v12, T11): shown when permission was
 * not granted or the server holds no live subscription for this session. Never shown together with
 * the offline banner, which takes priority: without a connection there is no way to tell whether the
 * subscription is still good.
 */
export function PushOffBanner({ show, onTurnOn }: { show: boolean; onTurnOn: () => void }) {
  if (!show) {
    return null;
  }
  return (
    <div className={styles.banner}>
      <Toast message={ru.push.off} tone="yellow" actionTitle={ru.push.turnOn} onAction={onTurnOn} />
    </div>
  );
}
