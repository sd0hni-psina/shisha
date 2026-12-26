import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';

import { ru } from '../../src/i18n/ru';
import { confirmMaster } from './staff';
import { emulateStandalone } from './standalone';

// The mockup venue of server/seed (tech.md §14 v4).
const JOIN_CODE = '4815';
const OWNER = { email: 'owner@example.kz', password: 'kalyan-4815' };
const t = ru.hookah;
const status = ru.ui.status;
const CHECK = 'Проверьте кальян и узнайте у гостя, всё ли хорошо';
const SHAKE = 'Стряхните угли';
const PORTRAIT = { width: 390, height: 844 };
// tech.md §17: the second device follows within a second; the margin covers the test runner.
const SYNC = { timeout: 3000 };

test.skip(!process.env.E2E_DATABASE_URL, 'needs the seeded API: run make e2e');

// The push of tech.md §10 the server worker builds, from the shared contract fixture.
const pushFixture = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'contracts', 'fixtures', 'push.json'), 'utf8'),
) as { payload: { title: string; body: string; tag: string } };

type Json = Record<string, unknown>;

async function ownerToken(request: APIRequestContext): Promise<string> {
  const login = await request.post('/api/v1/auth/login', { data: OWNER });
  expect(login.ok()).toBe(true);
  return ((await login.json()) as { access_token: string }).access_token;
}

/** A fresh hall with tables 15 and 16, so parallel runs and browsers never share a hookah. */
async function freshHall(request: APIRequestContext): Promise<string> {
  const token = await ownerToken(request);
  const headers = { Authorization: `Bearer ${token}` };
  const name = `Задачи ${randomUUID().slice(0, 6)}`;
  const res = await request.post('/api/v1/halls', { headers, data: { name, field_w: 60, field_h: 40, sort_order: 60 } });
  expect(res.ok()).toBe(true);
  const hall = (await res.json()) as Json;
  for (const [label, x] of [['15', 4], ['16', 18]] as const) {
    const obj = await request.post(`/api/v1/halls/${String(hall.id)}/objects`, {
      headers,
      data: { kind: 'table', label, shape: 'rect', x, y: 4, w: 10, h: 8, rotation: 0, seats: 4 },
    });
    expect(obj.ok()).toBe(true);
  }
  return name;
}

type Master = { page: Page; name: string };

async function master(browser: Browser, request: APIRequestContext, hall: string, permissions: string[] = []): Promise<Master> {
  const context = await browser.newContext({ viewport: PORTRAIT, permissions });
  await emulateStandalone(context);
  const page = await context.newPage();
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

const object = (page: Page, label: string, word: string): Locator => page.getByRole('button', { name: `${label}, ${word}`, exact: true });
const sheet = (page: Page): Locator => page.getByRole('dialog');
/** The timeline row of an event: the title span sits in the row's text column. */
const row = (page: Page, title: string): Locator => sheet(page).getByText(title, { exact: true }).first().locator('xpath=../..');

async function startOn(page: Page, label: string): Promise<void> {
  await object(page, label, status.free).click();
  await sheet(page).getByRole('button', { name: t.start }).click();
  await expect(object(page, label, status.green)).toBeVisible();
}

// tech.md §17 slice 4: confirming on one phone clears the task on the other and moves no deadline.
test('a confirmation on one phone shows on the other and keeps the next deadline', async ({ browser, request }) => {
  test.setTimeout(60_000);
  const hall = await freshHall(request);
  const a = await master(browser, request, hall);
  const b = await master(browser, request, hall);
  try {
    await startOn(a.page, '15');
    await object(b.page, '15', status.green).click();
    await expect(row(b.page, CHECK).getByRole('button', { name: t.confirm })).toBeVisible();
    const shakeBefore = await row(b.page, SHAKE).innerText();

    // The master shook nothing yet but checked the guest early: «Выполнено» in the timeline.
    await row(a.page, CHECK).getByRole('button', { name: t.confirm }).click();
    await expect(row(a.page, CHECK).getByText(/^Выполнено \d\d:\d\d$/)).toBeVisible();
    await expect(row(b.page, CHECK).getByText(/^Выполнено \d\d:\d\d$/)).toBeVisible(SYNC);
    await expect(row(b.page, CHECK).getByRole('button', { name: t.confirm })).toHaveCount(0);

    // The shake still falls due at minute 15 of the hookah, not 15 minutes after the confirmation.
    const shakeAfter = await row(b.page, SHAKE).innerText();
    expect(shakeAfter.match(/через (\d\d):/)?.[1]).toBe(shakeBefore.match(/через (\d\d):/)?.[1]);
  } finally {
    await a.page.context().close();
    await b.page.context().close();
  }
});

type WorkerScope = {
  registration: { showNotification: (title: string, options?: Json) => Promise<void> };
  dispatchEvent(event: Event): boolean;
  PushEvent: new (type: string, init: { data: string }) => Event;
  shown?: Json[];
};

async function waitForControl(page: Page): Promise<void> {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 15_000 });
}

function worker(context: BrowserContext) {
  const [sw] = context.serviceWorkers();
  if (!sw) {
    throw new Error('no service worker');
  }
  return sw;
}

/** The data a push of this event would carry, read from the hall state as the owner. */
async function pushData(request: APIRequestContext, hallId: string, label: string, kind: string): Promise<Json> {
  const token = await ownerToken(request);
  const res = await request.get(`/api/v1/halls/${hallId}/state`, { headers: { Authorization: `Bearer ${token}` } });
  expect(res.ok()).toBe(true);
  const state = (await res.json()) as { objects: { id: string; label: string }[]; hookahs: { id: string; object_id: string; events: { id: string; kind: string; due_at: string }[] }[] };
  const obj = state.objects.find((o) => o.label === label);
  const hookah = state.hookahs.find((h) => h.object_id === obj?.id);
  const event = hookah?.events.find((e) => e.kind === kind);
  if (obj === undefined || hookah === undefined || event === undefined) {
    throw new Error(`no ${kind} event on ${label}`);
  }
  return {
    event_id: event.id,
    hookah_id: hookah.id,
    object_id: obj.id,
    hall_id: hallId,
    kind,
    due_at: event.due_at,
    deep_link: `/hall/${hallId}/object/${obj.id}`,
  };
}

async function tapButton(context: BrowserContext, action: string, data: Json): Promise<void> {
  await worker(context).evaluate(
    ({ action, data }) => {
      const event = new Event('notificationclick');
      Object.assign(event, { action, notification: { data, close: () => undefined }, waitUntil: (p: Promise<unknown>) => void p });
      (self as unknown as WorkerScope).dispatchEvent(event);
    },
    { action, data },
  );
}

test.describe('in Chromium', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Playwright WebKit has no notification permission; the iPhone check is manual');

  // tech.md §17 slice 4: «Беру» and «Выполнено» work straight from an Android notification.
  test('the buttons of a notification take and finish a task without opening the app', async ({ browser, request }) => {
    test.setTimeout(60_000);
    const hall = await freshHall(request);
    const a = await master(browser, request, hall);
    const b = await master(browser, request, hall);
    try {
      await startOn(a.page, '16');
      await a.page.keyboard.press('Escape');
      await waitForControl(a.page);
      const hallId = /\/hall\/([0-9a-f-]+)$/.exec(a.page.url())?.[1] ?? '';
      const data = await pushData(request, hallId, '16', 'check');
      await object(b.page, '16', status.green).click();

      await tapButton(a.page.context(), 'claim', data);
      await expect(row(b.page, CHECK).getByText(a.name)).toBeVisible(SYNC);

      await tapButton(a.page.context(), 'confirm', data);
      await expect(row(b.page, CHECK).getByText(/^Выполнено \d\d:\d\d$/)).toBeVisible(SYNC);
      // Nothing opened on the first phone: the request ran in the service worker.
      await expect(a.page).toHaveURL(/\/hall\/[0-9a-f-]+$/);
      // The page keeps its session although the worker rotated the refresh cookie.
      await a.page.reload();
      await expect(a.page.getByRole('heading', { name: hall })).toBeVisible();
    } finally {
      await a.page.context().close();
      await b.page.context().close();
    }
  });

  // tech.md §17 slice 4: with the app open the master gets a banner with a sound, not a second notification.
  test('an open app turns a push into a banner, and the profile records its arrival', async ({ browser, request }) => {
    const hall = await freshHall(request);
    const a = await master(browser, request, hall, ['notifications']);
    try {
      await waitForControl(a.page);
      const context = a.page.context();
      await worker(context).evaluate(() => {
        const scope = self as unknown as WorkerScope;
        scope.shown = [];
        scope.registration.showNotification = (title, options) => {
          scope.shown?.push({ title, ...options });
          return Promise.resolve();
        };
      });
      await worker(context).evaluate((json) => {
        const scope = self as unknown as WorkerScope;
        scope.dispatchEvent(new scope.PushEvent('push', { data: json }));
      }, JSON.stringify(pushFixture.payload));

      await expect(a.page.getByRole('status').getByText(ru.hall.alert(pushFixture.payload.title, pushFixture.payload.body))).toBeVisible();
      const shown = await worker(context).evaluate(() => JSON.parse(JSON.stringify((self as unknown as WorkerScope).shown ?? [])) as Json[]);
      // Shown for the browser's rules, silently, and closed at once by tag.
      expect(shown).toEqual([expect.objectContaining({ title: pushFixture.payload.title, tag: pushFixture.payload.tag, silent: true })]);

      // tech.md §17 slice 4: the profile shows when a push last reached this device.
      await a.page.goto('/settings/profile');
      const received = a.page.getByText(ru.push.lastReceived, { exact: true }).locator('xpath=following-sibling::dd[1]');
      await expect(received).toHaveText(/^\d\d\.\d\d \d\d:\d\d$/);
      await expect(a.page.getByText(ru.push.lastSent, { exact: true }).locator('xpath=following-sibling::dd[1]')).toHaveText(ru.push.never);
    } finally {
      await a.page.context().close();
    }
  });
});
