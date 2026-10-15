import { appendFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import { ru } from '../../src/i18n/ru';
import { serveDistCopy } from './staticServer';

const distDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist');

async function waitForControl(page: Page): Promise<void> {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 15_000 });
}

// Payload of tech.md §10 for one service event.
const EVENT_ID = '7d1f2c3e-4b5a-4c6d-8e7f-901a2b3c4d5e';
const HALL_ID = '2e6a8d14-7b3f-4a9c-8d51-6f0e2b7c9a13';
const OBJECT_ID = '0f4b9c2d-1e3a-4b5c-8d6e-7f8091a2b3c4';
const payload = {
  title: 'Стол 15',
  body: 'Стряхните угли',
  tag: `event-${EVENT_ID}`,
  renotify: true,
  data: {
    event_id: EVENT_ID,
    hookah_id: '3a2b1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d',
    object_id: OBJECT_ID,
    hall_id: HALL_ID,
    kind: 'shake',
    due_at: '2026-09-23T18:15:00Z',
    // Any route works; /install renders without a session or an installed app.
    deep_link: '/install?from=push',
  },
  actions: [
    { action: 'claim', title: 'Беру' },
    { action: 'confirm', title: 'Выполнено' },
  ],
};

type ShownNotification = { title: string; tag?: string; renotify?: boolean; data?: unknown; actions?: unknown };

// The tests compile with DOM types; this is the slice of the worker scope they touch.
type WorkerScope = {
  registration: { showNotification: (title: string, options?: Omit<ShownNotification, 'title'>) => Promise<void> };
  dispatchEvent(event: Event): boolean;
  PushEvent: new (type: string, init: { data: string }) => Event;
  shown?: ShownNotification[];
};

function worker(context: BrowserContext) {
  const [sw] = context.serviceWorkers();
  if (!sw) {
    throw new Error('no service worker');
  }
  return sw;
}

/**
 * Records what the worker asks the system to show. Headless Chromium accepts showNotification but
 * keeps the notification list only some of the time, so the tests assert on the request itself.
 */
async function recordNotifications(context: BrowserContext): Promise<void> {
  await worker(context).evaluate(() => {
    const scope = self as unknown as WorkerScope;
    scope.shown = [];
    scope.registration.showNotification = (title, options) => {
      scope.shown?.push({ title, ...options });
      return Promise.resolve();
    };
  });
}

async function shownNotifications(context: BrowserContext): Promise<ShownNotification[]> {
  return worker(context).evaluate(() => JSON.parse(JSON.stringify((self as unknown as WorkerScope).shown ?? [])) as ShownNotification[]);
}

/**
 * Runs the worker's push handler with a payload. CDP push delivery proved flaky in headless Chromium,
 * so the event is dispatched inside the worker: the handler, the parsing and the tag rule are the
 * same; delivery through a real push service is the manual test push of the slice 0 checklist.
 */
async function pushInWorker(context: BrowserContext, data: unknown): Promise<void> {
  await worker(context).evaluate((json) => {
    const scope = self as unknown as WorkerScope;
    scope.dispatchEvent(new scope.PushEvent('push', { data: json }));
  }, JSON.stringify(data));
}

test.describe('installable shell', () => {
  test('opens the install screen in a tab, registers the service worker and links a valid manifest', async ({ page, request }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/install$/);
    await expect(page.getByRole('heading', { name: ru.install.title, exact: true })).toBeVisible();
    await waitForControl(page);

    const href = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(href).toBe('/manifest.webmanifest');
    const manifest = (await (await request.get('/manifest.webmanifest')).json()) as Record<string, unknown>;
    expect(manifest).toMatchObject({
      name: 'Кальянный таймер',
      short_name: 'Кальян',
      display: 'standalone',
      orientation: 'any',
      start_url: '/',
      id: '/',
      background_color: '#0B0D12',
      theme_color: '#0B0D12',
    });
    const purposes = (manifest.icons as { sizes: string; purpose: string }[]).map((i) => `${i.sizes} ${i.purpose}`);
    expect(purposes).toEqual(['192x192 any', '512x512 any', '512x512 maskable']);

    await expect(page.locator('meta[name="theme-color"]')).toHaveCount(2);
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /viewport-fit=cover/);
  });

  test('keeps the shell and fonts in the precache but never the API', async ({ page }) => {
    await page.goto('/install');
    await waitForControl(page);
    const cached = await page.evaluate(async () => {
      const urls: string[] = [];
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        urls.push(...(await cache.keys()).map((r) => new URL(r.url).pathname));
      }
      return urls;
    });
    expect(cached).toContain('/index.html');
    expect(cached.some((u) => u.startsWith('/fonts/onest'))).toBe(true);
    expect(cached.some((u) => u.startsWith('/fonts/ibm-plex-mono'))).toBe(true);
    expect(cached.some((u) => u.startsWith('/api'))).toBe(false);
  });

  test('opens the shell offline while the API stays unreachable', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'Playwright WebKit fails offline navigations served by a service worker; the iPhone check is manual');
    await page.goto('/install');
    await waitForControl(page);

    await context.setOffline(true);
    await page.goto('/install');
    await expect(page.getByRole('heading', { name: ru.install.title, exact: true })).toBeVisible();
    const apiReached = await page.evaluate(async () => {
      try {
        await fetch('/api/v1/me');
        return true;
      } catch {
        return false;
      }
    });
    expect(apiReached).toBe(false);
    await context.setOffline(false);
  });
});

test.describe('push', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'WebKit in Playwright has no Notification permission to grant');
  // Granted when the context is created: a grant made later does not always reach a running worker.
  test.use({ permissions: ['notifications'] });

  test('tags every notification with its event so a repeat replaces it instead of stacking', async ({ page, context }) => {
    await page.goto('/install');
    await waitForControl(page);
    await recordNotifications(context);

    await pushInWorker(context, payload);
    await pushInWorker(context, payload);
    await expect.poll(() => shownNotifications(context)).toHaveLength(2);
    for (const n of await shownNotifications(context)) {
      expect(n).toMatchObject({ title: 'Стол 15', tag: `event-${EVENT_ID}`, renotify: true, data: payload.data });
      // Chromium on desktop supports action buttons, so the Android extras ride along.
      expect(n.actions).toEqual(payload.actions);
    }
  });

  test('shows a generic notification for a payload outside the contract', async ({ page, context }) => {
    await page.goto('/install');
    await waitForControl(page);
    await recordNotifications(context);
    await pushInWorker(context, { title: 'Стол 15', tag: 'wrong-tag', renotify: false });
    await expect.poll(() => shownNotifications(context)).toEqual([
      expect.objectContaining({ title: ru.pwa.push.fallbackTitle, tag: 'push-fallback' }),
    ]);
  });

  test('opens the deep link of the notification on tap', async ({ page, context }) => {
    await page.goto('/install');
    await waitForControl(page);
    // A real tap cannot be scripted and NotificationEvent needs a displayed notification, so the
    // handler gets the event shape it reads: notification.data, notification.close and waitUntil.
    await worker(context).evaluate((data) => {
      const event = new Event('notificationclick');
      Object.assign(event, {
        notification: { data, close: () => undefined },
        waitUntil: (p: Promise<unknown>) => void p,
      });
      (self as unknown as WorkerScope).dispatchEvent(event);
    }, payload.data);
    await expect(page).toHaveURL(/\/install\?from=push$/);
  });

  test('never leaves the app origin whatever the deep link says', async ({ page, context }) => {
    await page.goto('/install');
    await waitForControl(page);
    await worker(context).evaluate(() => {
      const event = new Event('notificationclick');
      Object.assign(event, {
        notification: { data: { deep_link: '//evil.example/steal' }, close: () => undefined },
        waitUntil: (p: Promise<unknown>) => void p,
      });
      (self as unknown as WorkerScope).dispatchEvent(event);
    });
    // "/" leads a browser tab to /install: the app stays on its own origin.
    await expect(page).toHaveURL(/^http:\/\/localhost:4173\/install$/);
  });
});

test.describe('update', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'one engine is enough for the update flow; the iPhone check is manual');

  // tech.md §12 v12, T20: a ready update no longer opens its sheet on its own, since that popped up
  // mid-shift while the master was using the app; a floating badge waits for a tap instead.
  test('picks up a new build, offers it from a badge, and reloads without clearing caches', async ({ browser }) => {
    const site = await serveDistCopy(distDir);
    const context = await browser.newContext({ baseURL: site.url });
    try {
      const page = await context.newPage();
      await page.goto('/install');
      await waitForControl(page);

      // A deploy changes sw.js; the app checks for it when it comes back to the foreground.
      await appendFile(join(site.dir, 'sw.js'), '\n// next build\n');
      await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration('/');
        await reg?.update();
      });

      const badge = page.getByRole('button', { name: ru.pwa.update.badge });
      await expect(badge).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('dialog', { name: ru.pwa.update.title })).toHaveCount(0);
      await badge.click();

      const dialog = page.getByRole('dialog', { name: ru.pwa.update.title });
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: ru.pwa.update.apply }).click();
      await page.waitForLoadState('load');
      await expect(page.getByRole('heading', { name: ru.install.title, exact: true })).toBeVisible();
      await expect(page.getByRole('dialog', { name: ru.pwa.update.title })).toHaveCount(0);
    } finally {
      await context.close();
      await site.close();
    }
  });
});
