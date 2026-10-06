import { ru } from '../i18n/ru';
import styles from './Spinner.module.css';

export type SpinnerProps = { size?: number };

export function Spinner({ size = 20 }: SpinnerProps) {
  return (
    <span className={styles.spinner} style={{ width: size, height: size }} role="status" aria-label={ru.ui.loading}>
      <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
        <circle className={styles.track} cx="12" cy="12" r="9" fill="none" strokeWidth="3" />
        <path className={styles.arc} d="M12 3a9 9 0 0 1 9 9" fill="none" strokeWidth="3" strokeLinecap="round" />
      </svg>
    </span>
  );
}
