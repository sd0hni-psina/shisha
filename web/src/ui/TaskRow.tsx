import type { ReactNode } from 'react';

import { Badge } from './Badge';
import { Icon } from './icons';
import { TONE_ICON, toneVars, type Tone } from './tokens';
import styles from './TaskRow.module.css';

export type TaskRowProps = {
  objectLabel: string;
  title: string;
  timeText: string;
  tone: Tone;
  right?: ReactNode;
};

/** Row of the task list and of the hookah timeline (tech.md §12). Icon and time badge repeat the tone. */
export function TaskRow({ objectLabel, title, timeText, tone, right }: TaskRowProps) {
  return (
    <div className={styles.row} style={toneVars(tone)}>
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
