import { cx } from './cx';
import { Icon, type IconName } from './icons';
import styles from './IconButton.module.css';

export type IconButtonProps = {
  icon: IconName;
  onClick: () => void;
  active?: boolean;
  accent?: boolean;
  /** v5: undo and redo of the layout editor stay disabled until there is a step to take. */
  disabled?: boolean;
  /** Required: an icon alone says nothing to a screen reader. */
  ariaLabel: string;
};

export function IconButton({ icon, onClick, active = false, accent = false, disabled = false, ariaLabel }: IconButtonProps) {
  return (
    <button
      type="button"
      className={cx(styles.button, active && styles.active, accent && styles.accent)}
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-pressed={active || undefined}
    >
      <Icon name={icon} size={24} />
    </button>
  );
}
