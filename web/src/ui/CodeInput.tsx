import { useRef, useState } from 'react';

import { ru } from '../i18n/ru';
import { cx } from './cx';
import styles from './CodeInput.module.css';

export type CodeInputProps = { length: 4; value: string; onChange: (value: string) => void };

/** Keeps digits only, at most length of them; paste of "12-34" gives "1234". */
export function sanitizeCode(raw: string, length: number): string {
  return raw.replace(/\D/g, '').slice(0, length);
}

/**
 * Four boxes over one real input: the system keyboard, paste and one-time-code autofill work as in a
 * plain field, while the boxes show progress at a glance.
 */
export function CodeInput({ length, value, onChange }: CodeInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const digits = sanitizeCode(value, length);
  return (
    <div className={styles.code} onClick={() => inputRef.current?.focus()}>
      <input
        ref={inputRef}
        className={styles.input}
        value={digits}
        onChange={(e) => onChange(sanitizeCode(e.currentTarget.value, length))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={length}
        aria-label={ru.ui.code}
      />
      {Array.from({ length }, (_, i) => (
        <span
          key={i}
          className={cx(styles.box, focused && i === Math.min(digits.length, length - 1) && styles.active)}
          aria-hidden="true"
        >
          {digits[i] ?? ''}
        </span>
      ))}
    </div>
  );
}
