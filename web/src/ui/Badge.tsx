import { Icon, type IconName } from './icons';
import { toneVars, type Tone } from './tokens';
import styles from './Badge.module.css';

export type BadgeProps = { title: string; tone: Tone; icon?: IconName; onClick?: () => void };

/**
 * A pill with a word and, when given, an icon in the tone color: the text always carries the meaning.
 * tech.md §12 v12: with onClick it becomes a `<button>` of the same shape instead of a `<span>`; the
 * visible words give it its accessible name, so it needs no separate ariaLabel.
 */
export function Badge({ title, tone, icon, onClick }: BadgeProps) {
  const content = (
    <>
      {icon && <Icon name={icon} size={14} />}
      <span>{title}</span>
    </>
  );
  if (onClick) {
    return (
      <button type="button" className={styles.badge} style={toneVars(tone)} data-tone={tone} onClick={onClick}>
        {content}
      </button>
    );
  }
  return (
    <span className={styles.badge} style={toneVars(tone)} data-tone={tone}>
      {content}
    </span>
  );
}
