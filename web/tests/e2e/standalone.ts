import type { BrowserContext } from '@playwright/test';

/**
 * Makes the page report display-mode: standalone, as the app launched from the home screen does.
 * Playwright cannot install a PWA, and the login screens open only in the installed app (tech.md §12 v4).
 */
export async function emulateStandalone(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const original = window.matchMedia.bind(window);
    window.matchMedia = (query: string): MediaQueryList => {
      if (!query.includes('display-mode: standalone')) {
        return original(query);
      }
      // MediaQueryList.matches is a read-only getter, so the answer is a plain object of the same shape.
      const answer = {
        matches: true,
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      };
      return answer as MediaQueryList;
    };
  });
}
