import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import meFixture from '../../../../contracts/fixtures/me.json';
import settingsFixture from '../../../../contracts/fixtures/settings.json';
import { ApiError, NetworkError } from '../../api/errors';
import type { Me, Plan } from '../../api/types';
import { ru } from '../../i18n/ru';
import { useMeStore } from '../../store/me';
import PlanScreen from './PlanScreen';

const master = (meFixture as { response: Me }).response;
const owner: Me = { ...master, staff: { ...master.staff, role: 'owner' } };
const plan = (settingsFixture as unknown as { plan: Plan }).plan;
const t = ru.plan;

const getPlan = vi.hoisted(() => vi.fn<() => Promise<Plan>>());
const savePlan = vi.hoisted(() => vi.fn<(p: Plan) => Promise<Plan>>());
vi.mock('../../api/endpoints', () => ({ getPlan, savePlan, getMe: vi.fn() }));

function renderPlan() {
  const router = createMemoryRouter(
    [
      { path: '/settings/plan', element: <PlanScreen /> },
      { path: '/settings/profile', element: <p>profile</p> },
    ],
    { initialEntries: ['/settings/plan'] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

const steppers = () => screen.getAllByRole('group');
const group = (label: string, nth = 0) => {
  const found = steppers().filter((g) => g.getAttribute('aria-labelledby') !== null && within(g).queryByText(label) !== null);
  const g = found[nth];
  if (g === undefined) throw new Error(`no stepper ${label}`);
  return g;
};
const press = (label: string, sign: 'increase' | 'decrease', nth = 0) =>
  fireEvent.click(within(group(label, nth)).getByRole('button', { name: `${ru.ui[sign]}: ${label}` }));
const saveButton = () => screen.getByRole<HTMLButtonElement>('button', { name: t.save });

beforeEach(() => {
  useMeStore.setState({ status: 'ready', me: owner, error: null });
  getPlan.mockResolvedValue(plan);
});
afterEach(() => {
  cleanup();
  getPlan.mockReset();
  savePlan.mockReset();
});

describe('PlanScreen', () => {
  it('shows a master why the plan is closed and never reads it', () => {
    useMeStore.setState({ status: 'ready', me: master, error: null });
    renderPlan();
    expect(screen.getByText(t.forbidden.title)).toBeTruthy();
    expect(getPlan).not.toHaveBeenCalled();
  });

  it('keeps «Сохранить» off until the draft changes, then sends the draft and takes the answer', async () => {
    renderPlan();
    await screen.findByText(t.preview);
    expect(saveButton().disabled).toBe(true);

    press(t.pushAttempts, 'increase');
    expect(saveButton().disabled).toBe(false);
    savePlan.mockResolvedValue({ ...plan, push_max_attempts: 4 });
    fireEvent.click(saveButton());

    await screen.findByText(t.saved);
    expect(savePlan).toHaveBeenCalledWith({ ...plan, push_max_attempts: 4 });
    expect(saveButton().disabled).toBe(true);
  });

  it('marks the field of a local rule and blocks the save (tech.md §12 v8)', async () => {
    renderPlan();
    await screen.findByText(t.preview);
    // Grace up to 600 s makes «Пропущено после срока» of 10 minutes no longer above it.
    for (let i = 0; i < 16; i += 1) press(t.grace, 'increase');
    expect(within(group(t.missed).parentElement as HTMLElement).getByRole('alert').textContent).toBe(t.reasons.missed_after_range);
    expect(saveButton().disabled).toBe(true);
    expect(screen.getByText(t.previewBroken)).toBeTruthy();
  });

  it('puts the reason of a server plan_invalid under its field and clears it on the next edit', async () => {
    renderPlan();
    await screen.findByText(t.preview);
    press(t.warn, 'increase');
    savePlan.mockRejectedValue(new ApiError(422, 'plan_invalid', '', { reason: 'push_repeat_range', field: 'push_repeat_sec' }));
    fireEvent.click(saveButton());

    await waitFor(() => expect(within(group(t.pushRepeat).parentElement as HTMLElement).getByRole('alert').textContent).toBe(t.reasons.push_repeat_range));
    press(t.warn, 'decrease');
    expect(within(group(t.pushRepeat).parentElement as HTMLElement).queryByRole('alert')).toBeNull();
  });

  it('offers a retry after a network error', async () => {
    renderPlan();
    await screen.findByText(t.preview);
    press(t.warn, 'increase');
    savePlan.mockRejectedValueOnce(new NetworkError('offline')).mockResolvedValueOnce(plan);
    fireEvent.click(saveButton());
    fireEvent.click(await screen.findByRole('button', { name: t.retry }));
    await screen.findByText(t.saved);
    expect(savePlan).toHaveBeenCalledTimes(2);
  });

  it('adds a step of the picked kind before the end and lists it in the preview', async () => {
    renderPlan();
    await screen.findByText(t.preview);
    fireEvent.click(screen.getByRole('button', { name: t.add }));
    fireEvent.click(screen.getByRole('button', { name: t.kinds.bowl }));
    expect(screen.getAllByText(t.kinds.bowl)).toHaveLength(2);
    // 80 minutes of life minus 5: the new bowl lands at 1:15.
    expect(screen.getByText('1:15')).toBeTruthy();
  });
});
