import type { ReactNode } from 'react';

import styles from './AppBar.module.css';

export type AppBarProps = {
  title: string;
  subtitle?: string;
  left?: ReactNode;
  right?: ReactNode;
  /** Usually a connection or status Badge in front of the title. */
  badge?: ReactNode;
};

export function AppBar({ title, subtitle, left, right, badge }: AppBarProps) {
  return (
    <header className={styles.bar}>
      {left}
      {badge}
      <div className={styles.titles}>
        <h1 className={styles.title}>{title}</h1>
        {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
      </div>
      <div className={styles.spacer} />
      {right && <div className={styles.right}>{right}</div>}
    </header>
  );
}
