import { cx } from './cx';
import { Icon, type IconName } from './icons';
import styles from './IconButton.module.css';

export type IconButtonProps = {
  icon: IconName;
  onClick: () => void;
  active?: boolean;
  accent?: boolean;
  /** Required: an icon alone says nothing to a screen reader. */
  ariaLabel: string;
};

export function IconButton({ icon, onClick, active = false, accent = false, ariaLabel }: IconButtonProps) {
  return (
    <button
      type="button"
      className={cx(styles.button, active && styles.active, accent && styles.accent)}
      onClick={onClick}
      aria-label={ariaLabel}
      aria-pressed={active || undefined}
    >
      <Icon name={icon} size={24} />
    </button>
  );
}
