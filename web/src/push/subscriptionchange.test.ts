import { describe, expect, it, vi } from 'vitest';

import { handleSubscriptionChange, type SubscriptionChangeDeps, type SubscriptionChangeEvent } from './subscriptionchange';

const json = (status: number, body: unknown) => new Response(body === null ? null : JSON.stringify(body), { status });

function deps(answers: (Response | Error)[]): SubscriptionChangeDeps & { calls: [string, RequestInit | undefined][] } {
  const calls: [string, RequestInit | undefined][] = [];
  return {
    calls,
    fetch: vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      calls.push([url, init]);
      const next = answers.shift();
      return next instanceof Error || next === undefined ? Promise.reject(next ?? new Error('no answer')) : Promise.resolve(next);
    }),
    lock: async (fn) => fn(),
  };
}

const newSub = (endpoint = 'https://push.invalid/new') => ({
  toJSON: () => ({ endpoint, keys: { p256dh: 'p256dh', auth: 'auth' } }),
});

type SavedBody = { endpoint: string; keys: { p256dh: string; auth: string }; standalone: boolean };
const savedBody = (calls: [string, RequestInit | undefined][]): SavedBody => JSON.parse(calls[1]?.[1]?.body as string) as SavedBody;

describe('handleSubscriptionChange', () => {
  it('saves the subscription the browser already supplied, without asking pushManager again', async () => {
    const d = deps([json(200, { access_token: 'fresh' }), json(204, null)]);
    const pushManager = { subscribe: vi.fn() };
    const event: SubscriptionChangeEvent = { oldSubscription: { options: null }, newSubscription: newSub() };

    await handleSubscriptionChange(d, event, pushManager);

    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(d.calls.map(([url]) => url)).toEqual(['/api/v1/auth/refresh', '/api/v1/push/subscriptions']);
    expect(savedBody(d.calls)).toEqual({ endpoint: 'https://push.invalid/new', keys: { p256dh: 'p256dh', auth: 'auth' }, standalone: true });
  });

  it('asks for a fresh subscription with the old options when the browser left that step undone', async () => {
    const d = deps([json(200, { access_token: 'fresh' }), json(204, null)]);
    const options = { userVisibleOnly: true } as PushSubscriptionOptions;
    const pushManager = { subscribe: vi.fn().mockResolvedValue(newSub('https://push.invalid/resubscribed')) };
    const event: SubscriptionChangeEvent = { oldSubscription: { options }, newSubscription: null };

    await handleSubscriptionChange(d, event, pushManager);

    expect(pushManager.subscribe).toHaveBeenCalledWith(options);
    expect(savedBody(d.calls).endpoint).toBe('https://push.invalid/resubscribed');
  });

  it('gives up quietly when there is nothing to resubscribe with', async () => {
    const d = deps([]);
    const pushManager = { subscribe: vi.fn() };
    const event: SubscriptionChangeEvent = { oldSubscription: { options: null }, newSubscription: null };

    await handleSubscriptionChange(d, event, pushManager);

    expect(d.calls).toHaveLength(0);
  });

  it('gives up quietly when the refresh fails', async () => {
    const d = deps([json(401, { error: { code: 'unauthorized', message: 'x' } })]);
    const pushManager = { subscribe: vi.fn() };
    const event: SubscriptionChangeEvent = { oldSubscription: { options: null }, newSubscription: newSub() };

    await expect(handleSubscriptionChange(d, event, pushManager)).resolves.toBeUndefined();
    expect(d.calls).toHaveLength(1);
  });
});
