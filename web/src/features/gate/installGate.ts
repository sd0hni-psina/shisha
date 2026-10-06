import { isStandalone } from '../../push/standalone';

const BYPASS_KEY = 'install.bypass';

/**
 * Whether the screens behind /install may open: only in the installed app (tech.md §12 v4), or in the
 * dev build after "Продолжить во вкладке". The production bundle never reads the bypass.
 */
export function isInstalled(): boolean {
  return isStandalone() || (import.meta.env.DEV && readBypass());
}

function readBypass(): boolean {
  try {
    return globalThis.sessionStorage?.getItem(BYPASS_KEY) === '1';
  } catch {
    return false;
  }
}

/** Dev build only: lets this tab past /install until it is closed. */
export function bypassInstallForDev(): void {
  if (!import.meta.env.DEV) {
    return;
  }
  try {
    globalThis.sessionStorage?.setItem(BYPASS_KEY, '1');
  } catch {
    // Without sessionStorage the bypass is impossible; the dev installs the app or uses Playwright.
  }
}
