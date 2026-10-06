import { ru } from '../i18n/ru';
import { Badge } from './Badge';
import { Button } from './Button';
import { TONE_ICON, toneVars, type Tone } from './tokens';
import styles from './TaskCard.module.css';

export type TaskCardProps = {
  /** Already localized object name, e.g. "Стол 4" or "Б1". */
  objectLabel: string;
  title: string;
  timeText: string;
  tone: Tone;
  /** Name of the master who took the task; replaces the claim action. */
  claimedBy?: string;
  onClaim?: () => void;
};

/** Card of the "Требуют внимания" strip (tech.md §12): 236×112, tone stripe on the left. */
export function TaskCard({ objectLabel, title, timeText, tone, claimedBy, onClaim }: TaskCardProps) {
  return (
    <article className={styles.card} style={toneVars(tone)}>
      <h3 className={styles.object}>{objectLabel}</h3>
      <p className={styles.title}>{title}</p>
      <div className={styles.row}>
        <Badge title={timeText} tone={tone} icon={TONE_ICON[tone]} />
        {claimedBy !== undefined ? (
          <Badge title={claimedBy} tone="accent" icon="hand" />
        ) : (
          onClaim && <Button title={ru.ui.claim} onClick={onClaim} variant="ghost" size="sm" icon="hand" />
        )}
      </div>
    </article>
  );
}
