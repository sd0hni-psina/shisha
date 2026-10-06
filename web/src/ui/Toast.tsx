import { Button } from './Button';
import { Icon } from './icons';
import { TONE_ICON, toneVars, type Tone } from './tokens';
import styles from './Toast.module.css';

export type ToastProps = { message: string; tone: Tone; actionTitle?: string; onAction?: () => void };

/** Short notice above the tab bar. role=status lets a screen reader announce it without moving focus. */
export function Toast({ message, tone, actionTitle, onAction }: ToastProps) {
  return (
    <div className={styles.toast} style={toneVars(tone)} role="status" aria-live="polite">
      <span className={styles.icon}>
        <Icon name={TONE_ICON[tone]} size={18} />
      </span>
      <span className={styles.message}>{message}</span>
      {actionTitle !== undefined && onAction !== undefined && (
        <Button title={actionTitle} onClick={onAction} variant="ghost" size="sm" />
      )}
    </div>
  );
}
