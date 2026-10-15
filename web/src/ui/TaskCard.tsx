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
  /** v12 (P5): whether the current master is the one named in claimedBy. */
  claimedByMe?: boolean;
  /** v12 (P5): with claimedByMe, replaces the name badge with a «Выполнено» button. */
  onConfirm?: () => void;
  confirmDisabled?: boolean;
  /** v12 (P6): Station mode grows «Беру» and «Выполнено» from sm to md. */
  big?: boolean;
  /** v6: a tap on the card opens its object; the claim button inside does not. */
  onClick?: () => void;
};

/** Card of the "Требуют внимания" strip (tech.md §12): 236×112, tone stripe on the left. */
export function TaskCard({ objectLabel, title, timeText, tone, claimedBy, onClaim, claimDisabled, claimedByMe, onConfirm, confirmDisabled, big = false, onClick }: TaskCardProps) {
  const size = big ? 'md' : 'sm';
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (onClick !== undefined && e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onClick();
    }
  };
  // An article with a button role, not a <button>: the card may hold its own claim button.
  const clickable = onClick === undefined ? {} : { role: 'button', tabIndex: 0, onClick, onKeyDown };
  const action = () => {
    if (claimedByMe === true && onConfirm !== undefined) {
      return (
        <span onClick={(e) => e.stopPropagation()}>
          <Button title={ru.hookah.confirm} onClick={onConfirm} variant="ghost" size={size} icon="check" disabled={confirmDisabled} />
        </span>
      );
    }
    if (claimedBy !== undefined) {
      return <Badge title={claimedBy} tone="accent" icon="hand" />;
    }
    if (onClaim) {
      return (
        <span onClick={(e) => e.stopPropagation()}>
          <Button title={ru.ui.claim} onClick={onClaim} variant="ghost" size={size} icon="hand" disabled={claimDisabled} />
        </span>
      );
    }
    return null;
  };
  return (
    <article className={cx(styles.card, onClick !== undefined && styles.clickable)} style={toneVars(tone)} {...clickable}>
      <h3 className={styles.object}>{objectLabel}</h3>
      <p className={styles.title}>{title}</p>
      <div className={styles.row}>
        <Badge title={timeText} tone={tone} icon={TONE_ICON[tone]} />
        {action()}
      </div>
    </article>
  );
}
