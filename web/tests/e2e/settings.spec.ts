import { randomUUID } from 'node:crypto';

import { expect, test, type APIRequestContext, type Browser, type Locator, type Page } from '@playwright/test';

import { ru } from '../../src/i18n/ru';
import { confirmMaster } from './staff';
import { emulateStandalone } from './standalone';

// The mockup venue of server/seed (tech.md §14 v4).
const JOIN_CODE = '4815';
const OWNER = { email: 'owner@example.kz', password: 'kalyan-4815' };
const PORTRAIT = { width: 390, height: 844 };
const status = ru.ui.status;

test.skip(!process.env.E2E_DATABASE_URL, 'needs the seeded API: run make e2e');

type Hall = { id: string; name: string; token: string };

async function ownerToken(request: APIRequestContext): Promise<string> {
  const login = await request.post('/api/v1/auth/login', { data: OWNER });
  expect(login.ok()).toBe(true);
  return ((await login.json()) as { access_token: string }).access_token;
}

/** A hall of its own for one test: parallel tests and both browsers never share tables. */
async function freshHall(request: APIRequestContext, sortOrder = 60): Promise<Hall> {
  const token = await ownerToken(request);
  const headers = { Authorization: `Bearer ${token}` };
  const name = `Настройки ${randomUUID().slice(0, 6)}`;
  const res = await request.post('/api/v1/halls', { headers, data: { name, field_w: 60, field_h: 40, sort_order: sortOrder } });
  expect(res.ok()).toBe(true);
  const id = ((await res.json()) as { id: string }).id;
  for (const [label, x] of [['15', 4], ['16', 18]] as const) {
    const obj = await request.post(`/api/v1/halls/${id}/objects`, {
      headers,
      data: { kind: 'table', label, shape: 'rect', x, y: 4, w: 10, h: 8, rotation: 0, seats: 4 },
    });
    expect(obj.ok()).toBe(true);
  }
  return { id, name, token };
}

type MasterOptions = { name?: string; watch?: (page: Page) => void; confirm?: boolean };

/** A master on a phone held upright; watch runs before the first navigation, so it sees the first socket. */
async function master(browser: Browser, request: APIRequestContext, hall: Hall, { name = `Мастер ${randomUUID().slice(0, 6)}`, watch, confirm = true }: MasterOptions = {}): Promise<Page> {
  const context = await browser.newContext({ viewport: PORTRAIT });
  await emulateStandalone(context);
  const page = await context.newPage();
  watch?.(page);
  await joinAs(page, name);
  await page.getByRole('button', { name: new RegExp(hall.name) }).click();
  await expect(page).toHaveURL(new RegExp(`/hall/${hall.id}$`));
  await expect(page.getByRole('heading', { name: new RegExp(hall.name) })).toBeVisible();
  if (confirm) {
    await confirmMaster(request, page, name);
  }
  return page;
}

async function joinAs(page: Page, name: string): Promise<void> {
  await page.goto('/join');
  await page.getByLabel(ru.ui.code).fill(JOIN_CODE);
  await page.getByRole('button', { name: ru.join.next }).click();
  await page.getByLabel(ru.join.nameLabel).fill(name);
  await page.getByRole('button', { name: ru.join.enter, exact: true }).click();
}

async function owner(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  await emulateStandalone(context);
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel(ru.account.email).fill(OWNER.email);
  await page.getByLabel(ru.account.password).fill(OWNER.password);
  await page.getByRole('button', { name: ru.account.login, exact: true }).click();
  await expect(page).toHaveURL(/\/hall\/[0-9a-f-]+$/);
  return page;
}

const object = (page: Page, label: string, word: string): Locator => page.getByRole('button', { name: `${label}, ${word}`, exact: true });

// tech.md §17 slice 5: a plan change reaches the devices by plan.updated. The test changes the text of
// the bowl step, which no other spec looks at, so parallel runs on the shared venue are not disturbed.
test('a saved plan reaches a master by plan.updated', async ({ browser, request }) => {
  const hall = await freshHall(request);
  const received: string[] = [];
  const m = await master(browser, request, hall, { watch: (p) => p.on('websocket', (ws) => ws.on('framereceived', (f) => received.push(String(f.payload)))) });
  const o = await owner(browser);
  try {
    const title = `Замените чашу ${randomUUID().slice(0, 6)}`;
    await o.goto('/settings/plan');
    await expect(o.getByRole('heading', { name: ru.plan.preview })).toBeVisible();
    await expect(o.getByRole('button', { name: ru.plan.save })).toBeDisabled();
    await o.getByLabel(ru.plan.text).nth(3).fill(title);
    await expect(o.getByText(title, { exact: true })).toBeVisible();
    await o.getByRole('button', { name: ru.plan.save }).click();
    await expect(o.getByText(ru.plan.saved)).toBeVisible();

    await expect.poll(() => received.some((f) => f.includes('"plan.updated"') && f.includes(title)), { timeout: 5_000 }).toBe(true);
  } finally {
    await m.context().close();
    await o.context().close();
  }
});

// tech.md §17 slice 5: the owner blocks a master, the master loses access at once and cannot join again.
test('a blocked master drops to /join and the code refuses them', async ({ browser, request }) => {
  const hall = await freshHall(request);
  const name = `Мастер ${randomUUID().slice(0, 6)}`;
  const m = await master(browser, request, hall, { name });
  const o = await owner(browser);
  try {
    await o.goto('/settings/staff');
    const card = o.locator('[class*="_member_"]').filter({ hasText: name });
    await card.getByRole('button', { name: ru.staff.block }).click();
    await o.getByRole('dialog', { name: ru.staff.blockTitle }).getByRole('button', { name: ru.staff.blockConfirm }).click();
    await expect(card.getByText(ru.staff.blocked)).toBeVisible();

    // A second for the contract, the rest for the test runner and the refresh round trip.
    await expect(m).toHaveURL(/\/join$/, { timeout: 4_000 });
    await joinAs(m, name);
    await expect(m.getByText(ru.join.blocked)).toBeVisible();
  } finally {
    await m.context().close();
    await o.context().close();
  }
});

// tech.md §19 slice 8: a new name sees the hall without actions until an administrator confirms it, and
// the phone follows the confirmation and a shift the administrator closes without a restart.
test('a new master waits for the confirmation, and a forgotten shift is closed for them', async ({ browser, request }) => {
  const hall = await freshHall(request);
  const name = `Мастер ${randomUUID().slice(0, 6)}`;
  const m = await master(browser, request, hall, { name, confirm: false });
  const o = await owner(browser);
  try {
    await expect(m.getByText(ru.hall.shift.pending)).toBeVisible();
    await object(m, '15', status.free).click();
    await expect(m.getByRole('dialog')).toBeVisible();
    await expect(m.getByRole('dialog').getByRole('button', { name: ru.hookah.start })).toHaveCount(0);

    await o.goto('/settings/staff');
    // The innermost block that holds both the name and «Подтвердить» is the member's row.
    await o.locator('[class*="_memberHead_"]').filter({ hasText: name }).getByRole('button', { name: ru.staff.confirm }).click();
    await expect(o.getByText(ru.staff.confirmedDone(name))).toBeVisible();
    await expect(m.getByRole('dialog').getByRole('button', { name: ru.hookah.start })).toBeVisible();
    await m.keyboard.press('Escape');

    await m.getByRole('button', { name: ru.hall.shift.start }).click();
    const onShift = m.getByRole('button', { name: /^На смене с \d\d:\d\d$/ });
    await expect(onShift).toBeVisible();

    await o.reload();
    const card = o.locator('[class*="_member_"]').filter({ hasText: name });
    await card.getByRole('button', { name: ru.staff.endShift }).click();
    await o.getByRole('dialog', { name: ru.staff.endShiftTitle }).getByRole('button', { name: ru.staff.endShiftConfirm }).click();
    await expect(o.getByText(ru.staff.endShiftDone(name))).toBeVisible();
    await expect(onShift).toHaveCount(0);
    await expect(m.getByRole('button', { name: ru.hall.shift.start })).toBeVisible();
  } finally {
    await m.context().close();
    await o.context().close();
  }
});

// tech.md §17 slice 5 and §9 v8: the hall name opens the halls, the pick redraws the screen and moves
// the same socket to the new room.
test('the hall name switches halls on the same socket', async ({ browser, request }) => {
  const first = await freshHall(request, 61);
  const second = await freshHall(request, 62);
  const sockets: string[] = [];
  const sent: string[] = [];
  const m = await master(browser, request, first, {
    watch: (p) =>
      p.on('websocket', (ws) => {
        sockets.push(ws.url());
        ws.on('framesent', (f) => sent.push(String(f.payload)));
      }),
  });
  try {
    await expect(object(m, '15', status.free)).toBeVisible();
    await m.getByRole('button', { name: new RegExp(first.name) }).click();
    const picker = m.getByRole('dialog', { name: ru.hall.picker.title });
    await expect(picker.getByText(ru.hall.picker.current)).toBeVisible();
    await picker.getByRole('button', { name: new RegExp(second.name) }).click();

    await expect(m).toHaveURL(new RegExp(`/hall/${second.id}$`));
    await expect(m.getByRole('heading', { name: new RegExp(second.name) })).toBeVisible();
    await expect(object(m, '15', status.free)).toBeVisible();
    expect(sockets).toHaveLength(1);
    expect(sent.some((f) => f.includes('"subscribe"') && f.includes(second.id))).toBe(true);
  } finally {
    await m.context().close();
  }
});

// tech.md §17 slice 5: no network shows the banner and holds the mutation buttons; the snapshot brings
// back what happened meanwhile.
test('offline shows the banner, holds the buttons and the snapshot restores the hall', async ({ browser, request }) => {
  const hall = await freshHall(request);
  const m = await master(browser, request, hall);
  try {
    await expect(object(m, '15', status.free)).toBeVisible();
    await m.context().setOffline(true);
    await expect(m.getByText(ru.offline.banner)).toBeVisible();
    await object(m, '15', status.free).click();
    await expect(m.getByRole('dialog').getByRole('button', { name: ru.hookah.start })).toBeDisabled();
    await m.keyboard.press('Escape');

    // Another device starts a hookah while this one is cut off.
    const headers = { Authorization: `Bearer ${hall.token}` };
    const state = (await (await request.get(`/api/v1/halls/${hall.id}/state`, { headers })).json()) as { objects: { id: string; label: string }[] };
    const table16 = state.objects.find((o) => o.label === '16');
    expect(table16).toBeDefined();
    const started = await request.post(`/api/v1/objects/${table16?.id ?? ''}/hookah`, { headers: { ...headers, 'Idempotency-Key': randomUUID() } });
    expect(started.status()).toBe(201);

    await m.context().setOffline(false);
    await expect(m.getByText(ru.offline.banner)).toBeHidden();
    await expect(object(m, '16', status.green)).toBeVisible();
    await object(m, '15', status.free).click();
    await expect(m.getByRole('dialog').getByRole('button', { name: ru.hookah.start })).toBeEnabled();
  } finally {
    await m.context().close();
  }
});
