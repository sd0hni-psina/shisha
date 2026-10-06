import { Icon, type IconName } from './icons';
import { toneVars, type Tone } from './tokens';
import styles from './Badge.module.css';

export type BadgeProps = { title: string; tone: Tone; icon?: IconName };

/** A pill with a word and, when given, an icon in the tone color: the text always carries the meaning. */
export function Badge({ title, tone, icon }: BadgeProps) {
  return (
    <span className={styles.badge} style={toneVars(tone)} data-tone={tone}>
      {icon && <Icon name={icon} size={14} />}
      <span>{title}</span>
    </span>
  );
}
