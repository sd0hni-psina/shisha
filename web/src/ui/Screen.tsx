import type { ReactNode } from 'react';

import { cx } from './cx';
import styles from './Screen.module.css';

export type ScreenProps = { children: ReactNode; footer?: ReactNode; scroll?: boolean };

/**
 * A full-height screen under the notch: content on top, an optional footer bar at the bottom.
 * In standalone mode the app draws under the system bars, so both ends respect the safe area.
 */
export function Screen({ children, footer, scroll = false }: ScreenProps) {
  return (
    <div className={styles.screen}>
      <div className={cx(styles.body, scroll && styles.scroll)}>{children}</div>
      {footer && <div className={styles.footer}>{footer}</div>}
    </div>
  );
}
