import type { ReactNode } from 'react';

import { Icon } from './icons';
import styles from './AppBar.module.css';

export type AppBarProps = {
  title: string;
  subtitle?: string;
  left?: ReactNode;
  right?: ReactNode;
  /** Usually a connection or status Badge in front of the title. */
  badge?: ReactNode;
  /** v8: the title and subtitle become one button with a chevron, the hall name that opens the halls. */
  onTitleClick?: () => void;
};

export function AppBar({ title, subtitle, left, right, badge, onTitleClick }: AppBarProps) {
  return (
    <header className={styles.bar}>
      {left}
      {badge}
      {onTitleClick === undefined ? (
        <div className={styles.titles}>
          <h1 className={styles.title}>{title}</h1>
          {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
        </div>
      ) : (
        // A heading may hold a button, a button may not hold a heading: the h1 goes outside.
        <h1 className={styles.heading}>
          <button type="button" className={styles.titleButton} onClick={onTitleClick} aria-haspopup="dialog">
            <span className={styles.titleRow}>
              <span className={styles.title}>{title}</span>
              <span className={styles.chevron}>
                <Icon name="chevron" size={18} />
              </span>
            </span>
            {subtitle && <span className={styles.subtitle}>{subtitle}</span>}
          </button>
        </h1>
      )}
      <div className={styles.spacer} />
      {right && <div className={styles.right}>{right}</div>}
    </header>
  );
}
