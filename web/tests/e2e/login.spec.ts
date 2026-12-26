import { randomUUID } from 'node:crypto';

import { expect, test, type Browser, type Page } from '@playwright/test';

import { ru } from '../../src/i18n/ru';
import { emulateStandalone } from './standalone';

// The mockup venue of server/seed: join code and the owner's documented login (tech.md §14 v4).
const JOIN_CODE = '4815';
const OWNER = { email: 'owner@example.kz', password: 'kalyan-4815' };

test.skip(!process.env.E2E_DATABASE_URL, 'needs the seeded API: run make e2e');

function uniqueName(prefix: string): string {
  return `${prefix} ${randomUUID().slice(0, 6)}`;
}

async function installedPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  await emulateStandalone(context);
  return context.newPage();
}

async function joinAs(page: Page, name: string, hall = 'Зал у окна'): Promise<void> {
  await page.goto('/');
  await expect(page).toHaveURL(/\/join$/);
  await page.getByLabel(ru.ui.code).fill(JOIN_CODE);
  await page.getByRole('button', { name: ru.join.next }).click();
  await page.getByLabel(ru.join.nameLabel).fill(name);
  await page.getByRole('button', { name: ru.join.enter, exact: true }).click();
  await expect(page.getByRole('heading', { name: ru.join.hallTitle })).toBeVisible();
  await page.getByRole('button', { name: new RegExp(hall) }).click();
  // tech.md §12 v5: "/" opens the picked hall; the profile is one tap away.
  await expect(page).toHaveURL(/\/hall\/[0-9a-f-]+$/);
  await openProfile(page);
  await expect(page.getByText(name)).toBeVisible();
}

async function openProfile(page: Page): Promise<void> {
  await page.getByRole('button', { name: ru.hall.profile }).click();
  await expect(page).toHaveURL(/\/settings\/profile$/);
}

test.describe('in a browser tab', () => {
  // tech.md §17 slice 1: a tab never gets past the install screen, and the screen says why.
  test('the login screens send the master to the install instructions', async ({ page }) => {
    for (const path of ['/', '/join', '/login', '/settings/profile']) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/install$/);
    }
    await expect(page.getByText(ru.install.why)).toBeVisible();
    await expect(page.getByRole('button', { name: ru.push.allow })).toHaveCount(0);
  });
});

test.describe('in the installed app', () => {
  test.beforeEach(async ({ context }) => {
    await emulateStandalone(context);
  });

  test('a master joins by code and name, picks a hall and stays in after a restart', async ({ page }) => {
    const name = uniqueName('Мастер');
    await joinAs(page, name);
    await expect(page.getByText(name)).toBeVisible();
    // tech.md §7 v13, T6: the code is the administrators' to give out.
    await expect(page.getByText(JOIN_CODE)).toHaveCount(0);

    // A restart drops the in-memory token; the hk_rt cookie brings the session back without a screen.
    await page.reload();
    await expect(page).toHaveURL(/\/settings\/profile$/);
    await expect(page.getByText(name)).toBeVisible();
  });

  test('a wrong code returns to the code step with its message', async ({ page }) => {
    await page.goto('/join');
    await page.getByLabel(ru.ui.code).fill('0000');
    await page.getByRole('button', { name: ru.join.next }).click();
    await page.getByLabel(ru.join.nameLabel).fill(uniqueName('Мастер'));
    await page.getByRole('button', { name: ru.join.enter, exact: true }).click();
    await expect(page.getByText(ru.errors.invalid_join_code)).toBeVisible();
    await expect(page.getByLabel(ru.ui.code)).toBeVisible();
  });

  // tech.md §17 slice 1: the theme survives a restart, and a second device of the master gets it too.
  test('the theme picked in the profile survives a restart and follows the master', async ({ page, browser }) => {
    const name = uniqueName('Мастер');
    await joinAs(page, name);
    await page.getByRole('radio', { name: ru.profile.themes.light }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    await page.reload();
    await expect(page.getByText(name)).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.getByRole('radio', { name: ru.profile.themes.light })).toHaveAttribute('aria-checked', 'true');

    const second = await installedPage(browser);
    try {
      await joinAs(second, name);
      await expect(second.locator('html')).toHaveAttribute('data-theme', 'light');
    } finally {
      await second.context().close();
    }
  });

  test('logout ends the session on this device', async ({ page }) => {
    await joinAs(page, uniqueName('Мастер'));
    await page.getByRole('button', { name: ru.profile.logout }).click();
    await expect(page).toHaveURL(/\/join$/);
    await page.reload();
    await expect(page).toHaveURL(/\/join$/);
  });

  test('the owner logs in with email and password', async ({ page }) => {
    await page.goto('/join');
    await page.getByRole('button', { name: ru.join.owner }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.getByLabel(ru.account.email).fill(OWNER.email);
    await page.getByLabel(ru.account.password).fill('не-тот-пароль');
    await page.getByRole('button', { name: ru.account.login, exact: true }).click();
    await expect(page.getByText(ru.account.wrongCredentials)).toBeVisible();

    await page.getByLabel(ru.account.password).fill(OWNER.password);
    await page.getByRole('button', { name: ru.account.login, exact: true }).click();
    await expect(page).toHaveURL(/\/hall\/[0-9a-f-]+$/);
    await openProfile(page);
    await expect(page.getByText(ru.profile.roles.owner).first()).toBeVisible();
    await expect(page.getByText(JOIN_CODE)).toBeVisible();
  });
});
