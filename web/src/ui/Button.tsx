import { cx } from './cx';
import { Icon, type IconName } from './icons';
import { Spinner } from './Spinner';
import styles from './Button.module.css';

export type ButtonVariant = 'pri' | 'sec' | 'dan' | 'ghost' | 'gdan';
export type ButtonSize = 'lg' | 'md' | 'sm';

export type ButtonProps = {
  title: string;
  onClick: () => void;
  variant: ButtonVariant;
  size: ButtonSize;
  loading?: boolean;
  disabled?: boolean;
  icon?: IconName;
};

const ICON_SIZE: Record<ButtonSize, number> = { lg: 20, md: 18, sm: 16 };

/** The only button markup in the app (tech.md §12): features never style their own buttons. */
export function Button({ title, onClick, variant, size, loading = false, disabled = false, icon }: ButtonProps) {
  const inert = disabled || loading;
  return (
    <button
      type="button"
      className={cx(styles.button, styles[variant], styles[size])}
      onClick={inert ? undefined : onClick}
      disabled={inert}
      aria-busy={loading || undefined}
    >
      {loading ? <Spinner size={ICON_SIZE[size]} /> : icon && <Icon name={icon} size={ICON_SIZE[size]} />}
      <span className={styles.title}>{title}</span>
    </button>
  );
}
