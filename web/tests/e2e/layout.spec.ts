import { randomUUID } from 'node:crypto';

import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';

import { ru } from '../../src/i18n/ru';
import { emulateStandalone } from './standalone';

// The mockup venue of server/seed (tech.md §14 v4).
const JOIN_CODE = '4815';
const OWNER = { email: 'owner@example.kz', password: 'kalyan-4815' };
const t = ru.layout;

test.skip(!process.env.E2E_DATABASE_URL, 'needs the seeded API: run make e2e');

async function installedPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  await emulateStandalone(context);
  return context.newPage();
}

async function loginOwner(page: Page): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(ru.account.email).fill(OWNER.email);
  await page.getByLabel(ru.account.password).fill(OWNER.password);
  await page.getByRole('button', { name: ru.account.login, exact: true }).click();
  await expect(page).toHaveURL(/\/hall\/[0-9a-f-]+$/);
}

async function joinMaster(page: Page, hall: string): Promise<void> {
  await page.goto('/join');
  await page.getByLabel(ru.ui.code).fill(JOIN_CODE);
  await page.getByRole('button', { name: ru.join.next }).click();
  await page.getByLabel(ru.join.nameLabel).fill(`Мастер ${randomUUID().slice(0, 6)}`);
  await page.getByRole('button', { name: ru.join.enter, exact: true }).click();
  await page.getByRole('button', { name: new RegExp(hall) }).click();
  await expect(page).toHaveURL(/\/hall\/[0-9a-f-]+$/);
}

const table = (page: Page, label: string): Locator => page.getByRole('button', { name: `${label}, ${ru.ui.status.free}`, exact: true });

async function save(page: Page): Promise<void> {
  await page.getByRole('button', { name: t.save, exact: true }).click();
  await expect(page.getByText(t.saved)).toBeVisible();
}

async function drag(page: Page, target: Locator, dx: number, dy: number): Promise<void> {
  const box = await target.boundingBox();
  if (box === null) {
    throw new Error('the object is not on screen');
  }
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i += 1) {
    await page.mouse.move(x + (dx * i) / 8, y + (dy * i) / 8);
  }
  await page.mouse.up();
}

// tech.md §17 slice 2: the owner draws a hall, overlaps warn without blocking the save, the batch after
// a drag is one request, and a master on another device sees every change at once by layout.updated.
test('the owner edits a hall and a master on another device sees it at once', async ({ browser }) => {
  const hall = `Терраса ${randomUUID().slice(0, 6)}`;
  const owner = await installedPage(browser);
  const master = await installedPage(browser);
  try {
    await loginOwner(owner);
    await owner.getByRole('button', { name: ru.hall.layout }).click();
    await expect(owner).toHaveURL(/\/settings\/layout$/);
    await owner.getByRole('button', { name: t.halls }).click();
    await owner.getByRole('button', { name: t.sheet.create }).click();
    await owner.getByLabel(t.sheet.name).fill(hall);
    await owner.getByRole('button', { name: t.sheet.createAction }).click();
    await expect(owner.getByText(t.subtitle(hall, 160, 100))).toBeVisible();

    await joinMaster(master, hall);
    await expect(master.getByRole('heading', { name: hall })).toBeVisible();
    await expect(master.getByRole('button', { name: ru.hall.layout })).toHaveCount(0);

    // Two new tables land on the same spot: the editor warns and still saves.
    await owner.getByRole('button', { name: t.tools.table }).click();
    await owner.getByRole('button', { name: t.tools.table }).click();
    await expect(owner.getByText(t.edits(2))).toBeVisible();
    await expect(owner.getByText(t.overlap('1', '2', 0))).toBeVisible();
    await save(owner);
    await expect(table(master, '1')).toBeVisible();
    await expect(table(master, '2')).toBeVisible();

    // Two drags, one save: one PUT /layout with both objects.
    const puts: string[] = [];
    owner.on('request', (r) => {
      if (r.method() === 'PUT' && r.url().includes('/layout')) {
        puts.push(r.postData() ?? '');
      }
    });
    const before = await table(master, '2').boundingBox();
    await drag(owner, table(owner, '2'), 120, 0);
    await drag(owner, table(owner, '1'), 0, 90);
    await expect(owner.getByText(t.edits(2))).toBeVisible();
    await expect(owner.getByText(t.overlap('1', '2', 0))).toHaveCount(0);
    await save(owner);
    expect(puts).toHaveLength(1);
    expect((JSON.parse(puts[0] ?? '{}') as { objects: unknown[] }).objects).toHaveLength(2);
    await expect.poll(async () => (await table(master, '2').boundingBox())?.x).toBeGreaterThan((before?.x ?? 0) + 20);

    // A removal reaches the master too.
    await table(owner, '1').click();
    await owner.getByRole('button', { name: t.tools.delete }).click();
    await save(owner);
    await expect(table(master, '1')).toHaveCount(0);
    await expect(table(master, '2')).toBeVisible();

    // tech.md §17 slice 2: a master does not open the editor.
    await master.goto('/settings/layout');
    await expect(master.getByText(t.forbidden.message)).toBeVisible();
  } finally {
    await owner.context().close();
    await master.context().close();
  }
});

// The draft lives until it is saved: undo takes a step back, and leaving with edits asks first.
test('undo, redo and the question before leaving with unsaved edits', async ({ browser }) => {
  const owner = await installedPage(browser);
  try {
    await loginOwner(owner);
    await owner.goto('/settings/layout');
    await expect(owner.getByText(t.subtitle('Зал у окна', 160, 100))).toBeVisible();
    await owner.getByRole('button', { name: t.tools.wall }).click();
    await expect(owner.getByText(t.edits(1))).toBeVisible();
    await owner.getByRole('button', { name: t.undo }).click();
    await expect(owner.getByText(t.edits(1))).toHaveCount(0);
    await owner.getByRole('button', { name: t.redo }).click();
    await expect(owner.getByText(t.edits(1))).toBeVisible();

    await owner.getByRole('button', { name: t.back }).click();
    await expect(owner.getByText(t.leave.title)).toBeVisible();
    await owner.getByRole('button', { name: ru.ui.cancel }).click();
    await expect(owner).toHaveURL(/\/settings\/layout$/);
    await owner.getByRole('button', { name: t.back }).click();
    await owner.getByRole('button', { name: t.leave.confirm }).click();
    await expect(owner).toHaveURL(/\/hall\/[0-9a-f-]+$/);
  } finally {
    await owner.context().close();
  }
});
