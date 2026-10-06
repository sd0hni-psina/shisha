import type { KeyboardEvent, ReactNode } from 'react';

import type { TableStatus } from '../api/types';
import { cx } from './cx';
import styles from './Card.module.css';

export type CardProps = { children: ReactNode; tone?: TableStatus; onClick?: () => void };

/**
 * Surface block. A tone tints the border and background like the mockup's overdue card; it never
 * replaces the words inside. With onClick the whole card is one tap target. It stays a div with a
 * button role so it may hold its own buttons, which a real <button> may not.
 */
export function Card({ children, tone, onClick }: CardProps) {
  const toneClass = tone !== undefined && tone !== 'free' ? styles[tone] : undefined;
  if (onClick === undefined) {
    return <div className={cx(styles.card, toneClass)}>{children}</div>;
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onClick();
    }
  };
  return (
    <div className={cx(styles.card, styles.clickable, toneClass)} role="button" tabIndex={0} onClick={onClick} onKeyDown={onKeyDown}>
      {children}
    </div>
  );
}
