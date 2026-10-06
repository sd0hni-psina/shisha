import { useRef, type KeyboardEvent } from 'react';

import { cx } from './cx';
import { Icon, type IconName } from './icons';
import styles from './SegmentedControl.module.css';

export type SegmentOption<T extends string> = { value: T; label: string; icon?: IconName };

export type SegmentedControlProps<T extends string> = {
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** v5: icon over the label, options share the width equally (the shape picker of the layout inspector). */
  stacked?: boolean;
};

/** One-of-N switch (Зал/Задачи in landscape, theme picker). Arrow keys move the choice. */
export function SegmentedControl<T extends string>({ options, value, onChange, stacked = false }: SegmentedControlProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) {
      return;
    }
    e.preventDefault();
    const current = options.findIndex((o) => o.value === value);
    const next = (current + step + options.length) % options.length;
    const option = options[next];
    if (option !== undefined) {
      onChange(option.value);
      refs.current[next]?.focus();
    }
  };
  return (
    <div className={cx(styles.group, stacked && styles.stacked)} role="radiogroup" onKeyDown={onKeyDown}>
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            className={cx(styles.option, on && styles.on)}
            onClick={() => onChange(o.value)}
          >
            {o.icon && <Icon name={o.icon} size={16} />}
            <span>{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}
