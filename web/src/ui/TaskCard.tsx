import type { KeyboardEvent } from 'react';

import { ru } from '../i18n/ru';
import { Badge } from './Badge';
import { Button } from './Button';
import { cx } from './cx';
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
  /** v8: «Беру» stays visible but cannot be tapped while its request runs or the network is gone. */
  claimDisabled?: boolean;
  /** v6: a tap on the card opens its object; the claim button inside does not. */
  onClick?: () => void;
};

/** Card of the "Требуют внимания" strip (tech.md §12): 236×112, tone stripe on the left. */
export function TaskCard({ objectLabel, title, timeText, tone, claimedBy, onClaim, claimDisabled, onClick }: TaskCardProps) {
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (onClick !== undefined && e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onClick();
    }
  };
  // An article with a button role, not a <button>: the card may hold its own claim button.
  const clickable = onClick === undefined ? {} : { role: 'button', tabIndex: 0, onClick, onKeyDown };
  return (
    <article className={cx(styles.card, onClick !== undefined && styles.clickable)} style={toneVars(tone)} {...clickable}>
      <h3 className={styles.object}>{objectLabel}</h3>
      <p className={styles.title}>{title}</p>
      <div className={styles.row}>
        <Badge title={timeText} tone={tone} icon={TONE_ICON[tone]} />
        {claimedBy !== undefined ? (
          <Badge title={claimedBy} tone="accent" icon="hand" />
        ) : (
          onClaim && (
            <span onClick={(e) => e.stopPropagation()}>
              <Button title={ru.ui.claim} onClick={onClaim} variant="ghost" size="sm" icon="hand" disabled={claimDisabled} />
            </span>
          )
        )}
      </div>
    </article>
  );
}
