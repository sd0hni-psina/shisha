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

const STORAGE_KEY = 'ui.theme';

/**
 * The theme saved on this device (tech.md §3: interface settings live in localStorage). Storage can
 * be missing or throw in private mode; then the system theme applies.
 */
export function readStoredTheme(): Theme | null {
  try {
    const value = globalThis.localStorage?.getItem(STORAGE_KEY);
    return value === 'dark' || value === 'light' ? value : null;
  } catch {
    return null;
  }
}

/** Remembers the choice on this device, so the next launch paints it before GET /me answers. */
export function storeTheme(theme: Theme): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, theme);
  } catch {
    // Private mode: the theme still applies for this launch and comes back from staff.theme next time.
  }
}

/** The explicit choice currently applied, or null while the system theme is followed. */
export function currentTheme(root: HTMLElement = document.documentElement): Theme | null {
  const value = root.getAttribute('data-theme');
  return value === 'dark' || value === 'light' ? value : null;
}
