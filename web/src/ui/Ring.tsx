import type { TableStatus } from '../api/types';
import { TONE_COLOR, statusTone } from './tokens';
import styles from './Ring.module.css';

export type RingProps = { progress: number; centerText: string; centerHint: string; tone: TableStatus };

// Geometry of the mockup: a 210 unit box, radius 88, stroke 12.
const R = 88;
const C = 2 * Math.PI * R;

/** Hookah timer ring (tech.md §12): 196px, 12px stroke, progress clockwise from the top. */
export function Ring({ progress, centerText, centerHint, tone }: RingProps) {
  const p = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  return (
    <div className={styles.ring} role="img" aria-label={`${centerText}, ${centerHint}`}>
      <svg viewBox="0 0 210 210" className={styles.svg} aria-hidden="true">
        <circle className={styles.track} cx="105" cy="105" r={R} />
        <circle
          className={styles.progress}
          cx="105"
          cy="105"
          r={R}
          stroke={TONE_COLOR[statusTone(tone)]}
          strokeDasharray={C}
          strokeDashoffset={C * (1 - p)}
          transform="rotate(-90 105 105)"
        />
      </svg>
      <div className={styles.center}>
        <span className={styles.text}>{centerText}</span>
        <span className={styles.hint}>{centerHint}</span>
      </div>
    </div>
  );
}
