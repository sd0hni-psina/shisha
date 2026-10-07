import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import settingsFixture from '../../../contracts/fixtures/settings.json';
import { setAccessToken } from './client';
import { decodePlan, decodeStaff, decodeStaffList, getPlan, patchStaff, rotateCode, savePlan } from './endpoints';
import { ApiError, planInvalidDetails } from './errors';
import type { Plan } from './types';

const fx = settingsFixture as unknown as Record<'plan' | 'plan_invalid' | 'staff' | 'staff_patch', unknown>;

// Client half of the contract tests of tech.md §11 v8; the server checks its answers against the same file.
describe('settings decoders against contracts/fixtures/settings.json', () => {
  it('accepts the plan answer and keeps every field, an absent repeat included', () => {
    const plan = decodePlan(fx.plan);
    expect(plan).toEqual(fx.plan);
    expect('repeat_every_sec' in (plan.steps[0] ?? {})).toBe(false);
  });

  it('accepts the staff list and the patch answer', () => {
    expect(decodeStaffList(fx.staff)).toEqual(fx.staff);
    expect(decodeStaff(fx.staff_patch)).toEqual(fx.staff_patch);
  });

  it.each([
    ['a staff list that is not an array', { staff: [] }],
    ['a member without blocked', [{ id: 'a', venue_id: 'v', display_name: 'Ерлан', role: 'master', theme: 'dark' }]],
  ])('rejects %s', (_name, body) => {
    expect(() => decodeStaffList(body)).toThrow();
  });
});

describe('settings endpoints', () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    setAccessToken('token');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    setAccessToken(null);
  });

  const answer = (status: number, body: unknown) => fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
  const sent = (i: number) => {
    const [url, init] = fetchMock.mock.calls[i] ?? [];
    return { url, method: init?.method, body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined };
  };

  it('reads and saves the plan, patches a member and rotates the code', async () => {
    answer(200, fx.plan);
    answer(200, fx.plan);
    answer(200, fx.staff_patch);
    answer(200, { join_code: '0042' });

    const plan = await getPlan();
    await expect(savePlan(plan)).resolves.toEqual(fx.plan);
    await expect(patchStaff('a/1', { role: 'admin' })).resolves.toEqual(fx.staff_patch);
    await expect(rotateCode()).resolves.toEqual({ join_code: '0042' });

    expect(sent(0)).toMatchObject({ url: '/api/v1/venues/current/service-plan', method: 'GET' });
    expect(sent(1)).toEqual({ url: '/api/v1/venues/current/service-plan', method: 'PUT', body: fx.plan });
    expect(sent(2)).toEqual({ url: '/api/v1/staff/a%2F1', method: 'PATCH', body: { role: 'admin' } });
    expect(sent(3)).toMatchObject({ url: '/api/v1/venues/current/rotate-code', method: 'POST' });
  });

  it('reads the reason and the field of plan_invalid', async () => {
    answer(422, fx.plan_invalid);
    const err = await savePlan(fx.plan as Plan).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(planInvalidDetails(err)).toEqual({ reason: 'missed_after_range', field: 'missed_after_sec' });
  });

  it('ignores details that are not a plan_invalid of the contract', () => {
    expect(planInvalidDetails(new ApiError(422, 'plan_invalid', '', { reason: 'too_tasty', field: 'x' }))).toBeNull();
    expect(planInvalidDetails(new ApiError(422, 'plan_invalid', '', { reason: 'grace_range' }))).toBeNull();
    expect(planInvalidDetails(new ApiError(400, 'validation_failed', '', { reason: 'grace_range', field: 'grace_sec' }))).toBeNull();
    expect(planInvalidDetails(new Error('boom'))).toBeNull();
  });
});
