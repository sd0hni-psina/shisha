import type { Theme } from '../api/types';

/**
 * Applies the master's theme choice. null removes the attribute, and tokens.css then follows
 * prefers-color-scheme: the system theme counts only while the master has not picked one.
 */
export function applyTheme(theme: Theme | null, root: HTMLElement = document.documentElement): void {
  if (theme === null) {
    root.removeAttribute('data-theme');
    return;
  }
  root.setAttribute('data-theme', theme);
}

/** The explicit choice currently applied, or null while the system theme is followed. */
export function currentTheme(root: HTMLElement = document.documentElement): Theme | null {
  const value = root.getAttribute('data-theme');
  return value === 'dark' || value === 'light' ? value : null;
}
