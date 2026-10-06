import { cx } from './cx';
import { Icon, type IconName } from './icons';
import styles from './ToolButton.module.css';

export type ToolButtonProps = {
  icon: IconName;
  title: string;
  onClick: () => void;
  active?: boolean;
  /** Destructive tool, drawn in the danger color ("Удалить"). */
  danger?: boolean;
  disabled?: boolean;
};

/** A tool of the layout editor rail: icon over a short caption, the active one tinted with the accent. */
export function ToolButton({ icon, title, onClick, active = false, danger = false, disabled = false }: ToolButtonProps) {
  return (
    <button
      type="button"
      className={cx(styles.tool, active && styles.active, danger && styles.danger)}
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active || undefined}
    >
      <Icon name={icon} size={22} />
      <span className={styles.title}>{title}</span>
    </button>
  );
}
