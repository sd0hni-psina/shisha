import { describe, expect, it, vi } from 'vitest';

import { isNotificationAction, runNotificationAction, type ActionDeps } from './action';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

function deps(answers: (Response | Error)[]): ActionDeps & { calls: [string, RequestInit | undefined][]; locked: string[] } {
  const calls: [string, RequestInit | undefined][] = [];
  const locked: string[] = [];
  let inLock = false;
  return {
    calls,
    locked,
    fetch: vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      calls.push([url, init]);
      if (inLock) {
        locked.push(url);
      }
      const next = answers.shift();
      return next instanceof Error || next === undefined ? Promise.reject(next ?? new Error('no answer')) : Promise.resolve(next);
    }),
    lock: async (fn) => {
      inLock = true;
      try {
        return await fn();
      } finally {
        inLock = false;
      }
    },
  };
}

describe('runNotificationAction', () => {
  it('refreshes the token under the lock, then confirms with it', async () => {
    const d = deps([json(200, { access_token: 'fresh' }), json(200, {})]);
    await expect(runNotificationAction(d, 'confirm', 'e/1')).resolves.toBe(true);
    expect(d.calls.map(([url, init]) => [url, init?.method, (init?.headers as Record<string, string>).Authorization])).toEqual([
      ['/api/v1/auth/refresh', 'POST', undefined],
      ['/api/v1/service-events/e%2F1/confirm', 'POST', 'Bearer fresh'],
    ]);
    expect(d.calls.every(([, init]) => init?.credentials === 'same-origin')).toBe(true);
    expect(d.locked).toEqual(['/api/v1/auth/refresh']);
  });

  it('takes the task with «Беру»', async () => {
    const d = deps([json(200, { access_token: 't' }), json(200, {})]);
    await expect(runNotificationAction(d, 'claim', 'e1')).resolves.toBe(true);
    expect(d.calls[1]?.[0]).toBe('/api/v1/service-events/e1/claim');
  });

  it.each([
    ['the session is over', [json(401, { error: { code: 'unauthorized', message: 'x' } })], 1],
    ['the task is no longer actionable', [json(200, { access_token: 't' }), json(409, { error: { code: 'event_not_actionable', message: 'x' } })], 2],
    ['the network is down', [new TypeError('Failed to fetch')], 1],
    ['the refresh answer breaks the contract', [json(200, { token: 't' })], 1],
  ])('fails when %s, so the app opens instead', async (_name, answers, calls) => {
    const d = deps(answers);
    await expect(runNotificationAction(d, 'confirm', 'e1')).resolves.toBe(false);
    expect(d.calls).toHaveLength(calls);
  });
});

describe('isNotificationAction', () => {
  it('knows the two buttons of tech.md §10 and nothing else', () => {
    expect(['claim', 'confirm', '', 'open', undefined].map(isNotificationAction)).toEqual([true, true, false, false, false]);
  });
});
