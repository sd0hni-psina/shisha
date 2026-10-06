import { cx } from './cx';
import { Icon, type IconName } from './icons';
import styles from './TabBar.module.css';

export type TabItem = { icon: IconName; title: string; badge?: number };

export type TabBarProps = { items: TabItem[]; value: number; onChange: (index: number) => void };

/** Bottom tabs "Зал" and "Задачи" with the red task counter (tech.md §12). value is the active index. */
export function TabBar({ items, value, onChange }: TabBarProps) {
  return (
    <nav className={styles.bar} role="tablist">
      {items.map((item, i) => (
        <button
          key={item.title}
          type="button"
          role="tab"
          aria-selected={i === value}
          className={cx(styles.tab, i === value && styles.active)}
          onClick={() => onChange(i)}
        >
          <Icon name={item.icon} size={24} />
          <span>{item.title}</span>
          {item.badge !== undefined && item.badge > 0 && (
            <span className={styles.count}>{item.badge > 99 ? '99+' : item.badge}</span>
          )}
        </button>
      ))}
    </nav>
  );
}
