import { TONE_COLOR, type Tone } from './tokens';
import styles from './Stat.module.css';

export type StatProps = { value: string; label: string; tone?: Tone };

/** Hall counter for the landscape layout: занято, скоро, просрочено (tech.md §12). */
export function Stat({ value, label, tone }: StatProps) {
  return (
    <div className={styles.stat}>
      <span className={styles.value} style={tone === undefined || tone === 'neutral' ? undefined : { color: TONE_COLOR[tone] }}>
        {value}
      </span>
      <span className={styles.label}>{label}</span>
    </div>
  );
}
