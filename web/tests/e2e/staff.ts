import { expect, type APIRequestContext, type Page } from '@playwright/test';

import { ru } from '../../src/i18n/ru';

const OWNER = { email: 'owner@example.kz', password: 'kalyan-4815' };

/**
 * Vouches for the master who just joined on page as the owner (tech.md §7 v13, P10): until then the
 * hall offers no actions. Returns once the page itself has learned of it by staff.updated (§9 v14),
 * so a spec may tap a button right away.
 */
export async function confirmMaster(request: APIRequestContext, page: Page, name: string): Promise<void> {
  await expect(page.getByText(ru.hall.shift.pending)).toBeVisible();
  const login = await request.post('/api/v1/auth/login', { data: OWNER });
  expect(login.ok()).toBe(true);
  const headers = { Authorization: `Bearer ${((await login.json()) as { access_token: string }).access_token}` };
  const list = await request.get('/api/v1/venues/current/staff', { headers });
  expect(list.ok()).toBe(true);
  const id = ((await list.json()) as { id: string; display_name: string }[]).find((s) => s.display_name === name)?.id;
  if (id === undefined) {
    throw new Error(`no staff named ${name}`);
  }
  const confirmed = await request.post(`/api/v1/staff/${id}/confirm`, { headers });
  expect(confirmed.ok()).toBe(true);
  await expect(page.getByRole('button', { name: ru.hall.shift.start })).toBeVisible();
}
