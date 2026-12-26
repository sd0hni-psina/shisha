import { randomUUID } from 'node:crypto';

import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Locator, type Page, type WebSocketRoute } from '@playwright/test';

import { ru } from '../../src/i18n/ru';
import { confirmMaster } from './staff';
import { emulateStandalone } from './standalone';

// The mockup venue of server/seed (tech.md §14 v4).
const JOIN_CODE = '4815';
const OWNER = { email: 'owner@example.kz', password: 'kalyan-4815' };
const t = ru.hookah;
const status = ru.ui.status;

test.skip(!process.env.E2E_DATABASE_URL, 'needs the seeded API: run make e2e');

type Json = Record<string, unknown>;

async function api(request: APIRequestContext, token: string, method: 'POST', path: string, data: Json): Promise<Json> {
  const res = await request.fetch(`/api/v1${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
  expect(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as Json;
}

async function ownerToken(request: APIRequestContext): Promise<string> {
  const login = await request.post('/api/v1/auth/login', { data: OWNER });
  expect(login.ok()).toBe(true);
  return ((await login.json()) as { access_token: string }).access_token;
}

/**
 * A fresh hall for one run: both browsers and a retry each get their own tables, so nothing a parallel
 * run started stands in the way. The owner builds it over the API, as the editor would.
 */
async function freshHall(request: APIRequestContext): Promise<string> {
  const token = await ownerToken(request);
  const name = `Кальяны ${randomUUID().slice(0, 6)}`;
  const hall = await api(request, token, 'POST', '/halls', { name, field_w: 60, field_h: 40, sort_order: 50 });
  const add = (kind: string, label: string, x: number, y: number, w: number, h: number) =>
    api(request, token, 'POST', `/halls/${String(hall.id)}/objects`, { kind, label, shape: 'rect', x, y, w, h, rotation: 0, seats: kind === 'table' ? 4 : 1 });
  await add('table', '15', 4, 4, 10, 8);
  await add('table', '16', 18, 4, 10, 8);
  await add('table', '22', 32, 4, 10, 8);
  await add('bar_seat', 'Б2', 4, 24, 16, 8);
  await add('partition', '', 50, 0, 2, 40);
  return name;
}

/** Moves the device clock of every page in the context by shiftMs: a phone with a wrong time. */
async function shiftClock(context: BrowserContext, shiftMs: number): Promise<void> {
  await context.addInitScript((shift) => {
    const RealDate = Date;
    class ShiftedDate extends RealDate {
      constructor(...args: ConstructorParameters<DateConstructor> | []) {
        if (args.length === 0) {
          super(RealDate.now() + shift);
        } else {
          super(...args);
        }
      }

      static override now(): number {
        return RealDate.now() + shift;
      }
    }
    window.Date = ShiftedDate as DateConstructor;
  }, shiftMs);
}

// A phone held upright: the desktop default of 1280×720 is landscape and has no tab bar.
const PORTRAIT = { width: 390, height: 844 };

async function master(browser: Browser, request: APIRequestContext, hall: string, clockShiftMs = 0): Promise<Page> {
  const context = await browser.newContext({ viewport: PORTRAIT });
  await emulateStandalone(context);
  if (clockShiftMs !== 0) {
    await shiftClock(context, clockShiftMs);
  }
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
  return page;
}

const object = (page: Page, label: string, word: string): Locator => page.getByRole('button', { name: `${label}, ${word}`, exact: true });
const sheet = (page: Page): Locator => page.getByRole('dialog');

// tech.md §17 slice 3: the second device sees a new hookah within a second. The margin covers the
// round trip of the test runner itself.
const SYNC = { timeout: 3000 };

test('two masters start, move and finish hookahs and see one state', async ({ browser, request }) => {
  test.setTimeout(90_000);
  const hall = await freshHall(request);
  const a = await master(browser, request, hall);
  // The second phone runs ten minutes ahead: its counters must still match the server (tech.md §17).
  const b = await master(browser, request, hall, 10 * 60_000);
  try {
    // A tap on a free table opens its sheet; the start turns it green on both phones.
    await object(a, '15', status.free).click();
    await expect(a).toHaveURL(/\/object\/[0-9a-f-]+$/);
    await expect(sheet(a).getByRole('heading', { name: t.objectName.table('15') })).toBeVisible();
    await sheet(a).getByRole('button', { name: t.start }).click();
    await expect(sheet(a).getByRole('img', { name: new RegExp(t.ringLeft) })).toBeVisible();
    await expect(object(a, '15', status.green)).toBeVisible();
    await expect(object(b, '15', status.green)).toBeVisible(SYNC);

    // The phone ten minutes ahead shows the same 1:20 counting down, not 1:10.
    await object(b, '15', status.green).click();
    await expect(sheet(b).getByRole('img', { name: /^1:(19:\d\d|20:00), / })).toBeVisible();
    await expect(sheet(b).getByText(t.startedBy(''), { exact: false })).toBeVisible();
    await b.keyboard.press('Escape');
    await expect(b).toHaveURL(/\/hall\/[0-9a-f-]+$/);

    // A bar seat holds its own hookah like a table.
    await a.keyboard.press('Escape');
    await object(a, 'Б2', status.free).click();
    await sheet(a).getByRole('button', { name: t.start }).click();
    await expect(object(b, 'Б2', status.green)).toBeVisible(SYNC);
    await a.keyboard.press('Escape');

    // A partition opens nothing and starts nothing.
    await a.getByRole('button', { name: ru.map.partition }).click();
    await expect(sheet(a)).toHaveCount(0);
    await expect(a).toHaveURL(/\/hall\/[0-9a-f-]+$/);

    // The guest moves from 15 to 22: the hookah keeps its time, table 15 is free again for both.
    await object(a, '15', status.green).click();
    const before = await sheet(a).getByRole('img').getAttribute('aria-label');
    await sheet(a).getByRole('button', { name: t.transfer }).click();
    // The picker lists every hall of the venue; parallel runs add their own table 22 elsewhere.
    const here = sheet(a).locator('section', { has: a.getByRole('heading', { name: hall, exact: true }) });
    await here.getByRole('button', { name: '22', exact: true }).click();
    await expect(a.getByText(t.transferred(t.objectName.table('22')))).toBeVisible();
    await expect(object(b, '22', status.green)).toBeVisible(SYNC);
    await expect(object(b, '15', status.free)).toBeVisible();
    await object(a, '22', status.green).click();
    const after = await sheet(a).getByRole('img').getAttribute('aria-label');
    expect(after?.slice(0, 4)).toBe(before?.slice(0, 4));
    await a.keyboard.press('Escape');

    // The second master finishes it: the table is free on the first phone.
    await object(b, '22', status.green).click();
    await sheet(b).getByRole('button', { name: t.finish }).click();
    await sheet(b).getByRole('button', { name: t.reasons.guest_left }).click();
    await expect(b.getByText(t.finished)).toBeVisible();
    await expect(object(a, '22', status.free)).toBeVisible(SYNC);

    // The tasks tab is one tap away and keeps the same connection.
    await a.getByRole('tab', { name: ru.hall.tabs.tasks }).click();
    await expect(a).toHaveURL(/\/tasks$/);
    await a.getByRole('tab', { name: ru.hall.tabs.hall }).click();
    await expect(object(a, 'Б2', status.green)).toBeVisible();
  } finally {
    await a.context().close();
    await b.context().close();
  }
});

// tech.md §17 slice 3: a killed socket comes back with a snapshot, and what happened meanwhile is there.
test('a dropped socket reconnects and takes the snapshot', async ({ browser, request }) => {
  const hall = await freshHall(request);
  const a = await master(browser, request, hall);
  const b = await master(browser, request, hall);
  const sockets: WebSocketRoute[] = [];
  let blocked = false;
  await a.routeWebSocket(/\/api\/v1\/ws/, (ws) => {
    if (blocked) {
      void ws.close();
      return;
    }
    ws.connectToServer();
    sockets.push(ws);
  });
  try {
    await a.reload();
    await expect(object(a, '15', status.free)).toBeVisible();
    expect(sockets).toHaveLength(1);

    blocked = true;
    await sockets[0]?.close();
    await expect(a.getByText(ru.ws.status.closed)).toBeVisible();
    await object(b, '15', status.free).click();
    await sheet(b).getByRole('button', { name: t.start }).click();
    await expect(object(b, '15', status.green)).toBeVisible();
    await expect(object(a, '15', status.free)).toBeVisible();

    blocked = false;
    // The bar names the connection only while it is not open (tech.md §12 v15).
    await expect(a.getByText(ru.ws.status.closed)).toHaveCount(0, { timeout: 15_000 });
    await expect(a.getByText(ru.ws.status.connecting)).toHaveCount(0, { timeout: 15_000 });
    await expect(object(a, '15', status.green)).toBeVisible(SYNC);
  } finally {
    await a.context().close();
    await b.context().close();
  }
});

// tech.md §17 slice 3: turning the phone switches the layout and keeps the state and the socket.
test('turning the phone switches to the landscape layout without reconnecting', async ({ browser, request }) => {
  const hall = await freshHall(request);
  const a = await master(browser, request, hall);
  const sockets: string[] = [];
  a.on('websocket', (ws) => sockets.push(ws.url()));
  try {
    await object(a, '16', status.free).click();
    await sheet(a).getByRole('button', { name: t.start }).click();
    await a.keyboard.press('Escape');
    await expect(object(a, '16', status.green)).toBeVisible();
    const opened = sockets.length;

    await a.setViewportSize({ width: 844, height: 390 });
    await expect(a.getByText(ru.hall.wholeField)).toBeVisible();
    await expect(a.getByText(ru.hall.stats.occupied)).toBeVisible();
    await expect(a.getByText(ru.hall.occupied(1, 4))).toBeVisible();
    await expect(object(a, '16', status.green)).toBeVisible();
    await expect(a.getByRole('tab', { name: ru.hall.tabs.tasks })).toHaveCount(0);

    await a.setViewportSize(PORTRAIT);
    await expect(a.getByRole('tab', { name: ru.hall.tabs.tasks })).toBeVisible();
    await expect(object(a, '16', status.green)).toBeVisible();
    expect(sockets.length).toBe(opened);
  } finally {
    await a.context().close();
  }
});
