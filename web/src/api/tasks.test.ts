import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import pushFixture from '../../../contracts/fixtures/push.json';
import eventFixture from '../../../contracts/fixtures/service_event.json';
import { setAccessToken } from './client';
import { claimEvent, confirmEvent, decodePushState, decodeServiceEvent, getPushState } from './endpoints';

const events = eventFixture as Record<'claimed' | 'confirmed' | 'confirmed_early', unknown>;
const { state, state_empty } = pushFixture as unknown as Record<'state' | 'state_empty', unknown>;
const states = { state, state_empty };

// Client half of the contract tests of tech.md §11 v7; the server checks its answers against the same files.
describe('task and push state decoders against the shared fixtures', () => {
  it.each(Object.entries(events))('accepts the %s answer of claim or confirm and keeps every field', (_name, answer) => {
    expect(decodeServiceEvent(answer)).toEqual(answer);
  });

  it.each(Object.entries(states))('accepts the %s answer of GET /push/subscriptions/current', (_name, answer) => {
    expect(decodePushState(answer)).toEqual(answer);
  });

  it.each([
    ['subscribed that is not a boolean', { subscribed: 'yes', last_sent_at: null }],
    ['a missing last_sent_at', { subscribed: true }],
    ['a last_sent_at that is a number', { subscribed: true, last_sent_at: 1 }],
  ])('rejects a push state with %s', (_name, body) => {
    expect(() => decodePushState(body)).toThrow();
  });
});

describe('task endpoints', () => {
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

  it('posts claim and confirm without a body and reads the current subscription', async () => {
    answer(200, events.claimed);
    answer(200, events.confirmed);
    answer(200, states.state);

    await expect(claimEvent('e/1')).resolves.toEqual(events.claimed);
    await expect(confirmEvent('e/1')).resolves.toEqual(events.confirmed);
    await expect(getPushState()).resolves.toEqual(states.state);

    const calls = fetchMock.mock.calls.map((c) => [c[1]?.method ?? 'GET', c[0], c[1]?.body]);
    expect(calls).toEqual([
      ['POST', '/api/v1/service-events/e%2F1/claim', undefined],
      ['POST', '/api/v1/service-events/e%2F1/confirm', undefined],
      ['GET', '/api/v1/push/subscriptions/current', undefined],
    ]);
  });
});
