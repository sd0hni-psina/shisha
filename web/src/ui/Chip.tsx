import { cx } from './cx';
import { Icon, type IconName } from './icons';
import styles from './Chip.module.css';

export type ChipProps = { title: string; icon?: IconName; warn?: boolean };

/** Overlay pill on the map: zoom level, a hint, an overlap warning. The parent positions it. */
export function Chip({ title, icon, warn = false }: ChipProps) {
  return (
    <span className={cx(styles.chip, warn && styles.warn)} role={warn ? 'alert' : undefined}>
      {icon && <Icon name={icon} size={14} />}
      <span>{title}</span>
    </span>
  );
}
