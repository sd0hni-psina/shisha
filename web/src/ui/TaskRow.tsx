import type { KeyboardEvent, ReactNode } from 'react';

import { Badge } from './Badge';
import { cx } from './cx';
import { Icon } from './icons';
import { TONE_ICON, toneVars, type Tone } from './tokens';
import styles from './TaskRow.module.css';

export type TaskRowProps = {
  objectLabel: string;
  title: string;
  timeText: string;
  tone: Tone;
  right?: ReactNode;
  /** v6: the whole row becomes one tap target. */
  onClick?: () => void;
};

/** Row of the task list and of the hookah timeline (tech.md §12). Icon and time badge repeat the tone. */
export function TaskRow({ objectLabel, title, timeText, tone, right, onClick }: TaskRowProps) {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (onClick !== undefined && e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onClick();
    }
  };
  const clickable = onClick === undefined ? {} : { role: 'button', tabIndex: 0, onClick, onKeyDown };
  return (
    <div className={cx(styles.row, onClick !== undefined && styles.clickable)} style={toneVars(tone)} {...clickable}>
      <span className={styles.dot}>
        <Icon name={TONE_ICON[tone]} size={16} />
      </span>
      <div className={styles.main}>
        <span className={styles.object}>{objectLabel}</span>
        <span className={styles.title}>{title}</span>
      </div>
      {timeText !== '' && <Badge title={timeText} tone={tone} />}
      {right}
    </div>
  );
}
