import { Button } from './Button';
import { Icon, type IconName } from './icons';
import styles from './EmptyState.module.css';

export type EmptyStateProps = {
  icon: IconName;
  title: string;
  message: string;
  actionTitle?: string;
  onAction?: () => void;
};

export function EmptyState({ icon, title, message, actionTitle, onAction }: EmptyStateProps) {
  return (
    <section className={styles.empty}>
      <span className={styles.icon}>
        <Icon name={icon} size={32} />
      </span>
      <h2 className={styles.title}>{title}</h2>
      <p className={styles.message}>{message}</p>
      {actionTitle !== undefined && onAction !== undefined && (
        <Button title={actionTitle} onClick={onAction} variant="sec" size="md" />
      )}
    </section>
  );
}
