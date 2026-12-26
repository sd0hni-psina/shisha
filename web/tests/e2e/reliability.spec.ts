import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Page, type WebSocketRoute } from '@playwright/test';

import { ru } from '../../src/i18n/ru';
import { confirmMaster } from './staff';
import { emulateStandalone } from './standalone';

// The push of tech.md §10 the server worker builds, from the shared contract fixture.
const pushFixture = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'contracts', 'fixtures', 'push.json'), 'utf8'),
) as { payload: { title: string; body: string } };

// The mockup venue of server/seed (tech.md §14 v4).
const JOIN_CODE = '4815';
const OWNER = { email: 'owner@example.kz', password: 'kalyan-4815' };
const status = ru.ui.status;
const PORTRAIT = { width: 390, height: 844 };
// tech.md §9 v12 (T10): a ping every 20s, each one waiting up to 10s for its own pong.
const PING_INTERVAL_MS = 20_000;
const PONG_TIMEOUT_MS = 10_000;

test.skip(!process.env.E2E_DATABASE_URL, 'needs the seeded API: run make e2e');

type Json = Record<string, unknown>;

async function ownerToken(request: APIRequestContext): Promise<string> {
  const login = await request.post('/api/v1/auth/login', { data: OWNER });
  expect(login.ok()).toBe(true);
  return ((await login.json()) as { access_token: string }).access_token;
}

/** A fresh hall with one table, so parallel runs and browsers never share a hookah. */
async function freshHall(request: APIRequestContext): Promise<string> {
  const token = await ownerToken(request);
  const headers = { Authorization: `Bearer ${token}` };
  const name = `Связь ${randomUUID().slice(0, 6)}`;
  const res = await request.post('/api/v1/halls', { headers, data: { name, field_w: 40, field_h: 40, sort_order: 90 } });
  expect(res.ok()).toBe(true);
  const hall = (await res.json()) as Json;
  const obj = await request.post(`/api/v1/halls/${String(hall.id)}/objects`, {
    headers,
    data: { kind: 'table', label: '1', shape: 'rect', x: 4, y: 4, w: 10, h: 8, rotation: 0, seats: 4 },
  });
  expect(obj.ok()).toBe(true);
  return name;
}

type Master = { page: Page; name: string };

/** Joins hall as a fresh master. routeWebSocket, when given, runs before the socket connects. */
async function master(browser: Browser, request: APIRequestContext, hall: string, opts: { permissions?: string[]; routeWebSocket?: (page: Page) => Promise<void> } = {}): Promise<Master> {
  const context = await browser.newContext({ viewport: PORTRAIT, permissions: opts.permissions ?? [] });
  await emulateStandalone(context);
  const page = await context.newPage();
  await opts.routeWebSocket?.(page);
  const name = `Мастер ${randomUUID().slice(0, 6)}`;
  await page.goto('/join');
  await page.getByLabel(ru.ui.code).fill(JOIN_CODE);
  await page.getByRole('button', { name: ru.join.next }).click();
  await page.getByLabel(ru.join.nameLabel).fill(name);
  await page.getByRole('button', { name: ru.join.enter, exact: true }).click();
  await page.getByRole('button', { name: new RegExp(hall) }).click();
  await expect(page).toHaveURL(/\/hall\/[0-9a-f-]+$/);
  await expect(page.getByRole('heading', { name: hall })).toBeVisible();
  await confirmMaster(request, page, name);
  return { page, name };
}

/** The real id of an object, so a deep_link points at something ObjectSheet will not bounce back from. */
async function objectId(request: APIRequestContext, hallId: string, label: string): Promise<string> {
  const token = await ownerToken(request);
  const res = await request.get(`/api/v1/halls/${hallId}/state`, { headers: { Authorization: `Bearer ${token}` } });
  expect(res.ok()).toBe(true);
  const state = (await res.json()) as { objects: { id: string; label: string }[] };
  const id = state.objects.find((o) => o.label === label)?.id;
  if (id === undefined) {
    throw new Error(`no object labeled ${label}`);
  }
  return id;
}

const object = (page: Page, label: string, word: string) => page.getByRole('button', { name: `${label}, ${word}`, exact: true });
const sheet = (page: Page) => page.getByRole('dialog');

async function startOn(page: Page, label: string): Promise<void> {
  await object(page, label, status.free).click();
  await sheet(page).getByRole('button', { name: ru.hookah.start }).click();
  await expect(object(page, label, status.green)).toBeVisible();
  await page.keyboard.press('Escape');
}

/**
 * Forwards every message both ways until killed, exactly like the real socket, so the same
 * connection can go silent and recover without a page reload between the two. reconnected resolves
 * once the client opens its next WebSocket, which is also the signal to revive(): reviving any
 * earlier would let a late pong rescue the dying connection and cancel the reconnect this test needs.
 */
async function deadSocketSwitch(page: Page): Promise<{ kill: () => void; revive: () => void; reconnected: Promise<void> }> {
  const state = { dead: false, connections: 0 };
  let onReconnect: (() => void) | undefined;
  const reconnected = new Promise<void>((resolve) => {
    onReconnect = resolve;
  });
  await page.routeWebSocket(/\/api\/v1\/ws/, (ws: WebSocketRoute) => {
    state.connections += 1;
    if (state.connections === 2) {
      onReconnect?.();
    }
    const server = ws.connectToServer();
    ws.onMessage((message) => {
      if (!state.dead) {
        server.send(message);
      }
    });
    server.onMessage((message) => {
      if (!state.dead) {
        ws.send(message);
      }
    });
  });
  return {
    kill: () => {
      state.dead = true;
    },
    revive: () => {
      state.dead = false;
    },
    reconnected,
  };
}

// tech.md §9 v12, T10: a socket that answers no ping at all still recovers, replacing the store with
// a fresh snapshot instead of staying stuck on whatever it last knew.
test('a dead socket with no pong reconnects and catches up on what it missed', async ({ browser, request }) => {
  // The client needs a real ping interval and pong deadline to notice the socket is dead.
  test.setTimeout(150_000);
  const hall = await freshHall(request);
  let switchRef: { kill: () => void; revive: () => void; reconnected: Promise<void> } | undefined;
  const a = await master(browser, request, hall, {
    routeWebSocket: async (page) => {
      switchRef = await deadSocketSwitch(page);
    },
  });
  const b = await master(browser, request, hall);
  const socket = switchRef;
  if (socket === undefined) {
    throw new Error('routeWebSocket never ran');
  }
  try {
    // The first ping, right after open, still gets a real pong: only the next cycle goes silent.
    socket.kill();
    await b.page.waitForTimeout(1000);
    await startOn(b.page, '1');
    await expect(object(a.page, '1', status.green)).not.toBeVisible();

    // Waits out the real ping interval and pong deadline; revives the instant the client reconnects,
    // before the new connection's own first ping can time out too.
    await socket.reconnected;
    socket.revive();
    // A generous margin: reviving a hair late would cost the new connection one more full cycle.
    await expect(object(a.page, '1', status.green)).toBeVisible({ timeout: PING_INTERVAL_MS + PONG_TIMEOUT_MS + 10_000 });
  } finally {
    await a.page.context().close();
    await b.page.context().close();
  }
});

type WorkerScope = { dispatchEvent(event: Event): boolean };

/** A tap on a notification's own body: event.action stays empty (CLAUDE.md §7, every platform). */
async function tapBody(context: BrowserContext, data: Json): Promise<void> {
  const [sw] = context.serviceWorkers();
  if (!sw) {
    throw new Error('no service worker');
  }
  await sw.evaluate(
    ({ data }) => {
      const event = new Event('notificationclick');
      Object.assign(event, { action: '', notification: { data, close: () => undefined }, waitUntil: (p: Promise<unknown>) => void p });
      (self as unknown as WorkerScope).dispatchEvent(event);
    },
    { data },
  );
}

test.describe('in Chromium', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Playwright WebKit has no notification permission; the iPhone check is manual');

  // tech.md §10 v12, T9: the banner is mounted at the app root, not only on the hall route.
  test('a push raises its banner from any screen, not only the hall', async ({ browser, request }) => {
    const hall = await freshHall(request);
    const a = await master(browser, request, hall, { permissions: ['notifications'] });
    try {
      await a.page.goto('/settings/profile');
      await expect(a.page.getByRole('heading', { name: ru.profile.title })).toBeVisible();

      await a.page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 15_000 });
      const [sw] = a.page.context().serviceWorkers();
      if (!sw) {
        throw new Error('no service worker');
      }
      await sw.evaluate((json) => {
        type PushScope = { dispatchEvent(event: Event): boolean; PushEvent: new (type: string, init: { data: string }) => Event };
        const scope = self as unknown as PushScope;
        scope.dispatchEvent(new scope.PushEvent('push', { data: json }));
      }, JSON.stringify(pushFixture.payload));

      await expect(a.page.getByRole('status').getByText(ru.hall.alert(pushFixture.payload.title, pushFixture.payload.body))).toBeVisible();
      // Still on the profile: the banner showed up without the app moving anyone anywhere on its own.
      await expect(a.page.getByRole('heading', { name: ru.profile.title })).toBeVisible();
    } finally {
      await a.page.context().close();
    }
  });

  // tech.md §10 v12, T15: notificationclick moves the open app through postMessage and the router,
  // never a document reload, which would throw away the in-memory access token.
  test('a tap on a notification opens its object without reloading the page', async ({ browser, request }) => {
    const hall = await freshHall(request);
    const a = await master(browser, request, hall);
    try {
      await startOn(a.page, '1');
      await a.page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 15_000 });
      await a.page.evaluate(() => {
        (window as unknown as { __aliveMarker: string }).__aliveMarker = 'still here';
      });

      const hallId = /\/hall\/([0-9a-f-]+)$/.exec(a.page.url())?.[1] ?? '';
      const id = await objectId(request, hallId, '1');
      await tapBody(a.page.context(), { deep_link: `/hall/${hallId}/object/${id}` });

      await expect(a.page).toHaveURL(`/hall/${hallId}/object/${id}`);
      const marker = await a.page.evaluate(() => (window as unknown as { __aliveMarker?: string }).__aliveMarker);
      expect(marker).toBe('still here');
    } finally {
      await a.page.context().close();
    }
  });
});
