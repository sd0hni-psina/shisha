import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import hookahFixture from '../../../contracts/fixtures/hookah.json';
import wsEvents from '../../../contracts/fixtures/ws_events.json';
import { setAccessToken } from './client';
import { decodeHallState, decodeHookah, finishHookah, getHallState, startHookah, transferHookah } from './endpoints';

const fx = hookahFixture as { started: unknown; transferred: unknown; finished: unknown };
type Loose = Record<string, unknown>;

function snapshotData(): unknown {
  const envs = (wsEvents as { envelopes: { envelope: { type: string; data: unknown } }[] }).envelopes;
  return envs.find((e) => e.envelope.type === 'state.snapshot')?.envelope.data;
}

// Client half of the hookah contract test; the server checks its live answers against the same file.
describe('hookah decoders against contracts/fixtures/hookah.json', () => {
  it.each([
    ['started', fx.started],
    ['transferred', fx.transferred],
    ['finished', fx.finished],
  ])('accepts the %s answer and keeps every field', (_name, answer) => {
    expect(decodeHookah(answer)).toEqual(answer);
  });

  it('accepts the snapshot of ws_events.json as GET /halls/{id}/state', () => {
    const data = snapshotData();
    expect(decodeHallState(data)).toEqual(data);
  });

  it.each([
    ['a status outside the list', { status: 'blue' }],
    ['a missing threshold', { grace_sec: undefined }],
    ['a fractional threshold', { warn_before_sec: 1.5 }],
    ['finished_at missing instead of null', { finished_at: undefined }],
    ['events that are not a list', { events: {} }],
  ])('rejects a hookah with %s', (_name, change) => {
    expect(() => decodeHookah({ ...(fx.started as Loose), ...change })).toThrow();
  });

  it('rejects an event with a state outside the list', () => {
    const h = structuredClone(fx.started) as { events: Loose[] };
    h.events[0] = { ...h.events[0], state: 'snoozed' };
    expect(() => decodeHookah(h)).toThrow();
  });
});

describe('hookah endpoints', () => {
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

  it('sends each request to its route of tech.md §8 with the key in the header', async () => {
    answer(201, fx.started);
    answer(200, fx.transferred);
    answer(200, fx.finished);
    answer(200, snapshotData());

    await expect(startHookah('o1', 'key-1')).resolves.toEqual(fx.started);
    await expect(transferHookah('h1', { to_object_id: 'o2' })).resolves.toEqual(fx.transferred);
    await expect(finishHookah('h1', { reason: 'guest_left' })).resolves.toEqual(fx.finished);
    await getHallState('hall-1');

    const calls = fetchMock.mock.calls.map((c) => {
      const init = c[1];
      const headers = init?.headers as Record<string, string>;
      return [init?.method, c[0], headers['Idempotency-Key'], init?.body === undefined ? undefined : (JSON.parse(init.body as string) as unknown)];
    });
    expect(calls).toEqual([
      ['POST', '/api/v1/objects/o1/hookah', 'key-1', undefined],
      ['POST', '/api/v1/hookahs/h1/transfer', undefined, { to_object_id: 'o2' }],
      ['POST', '/api/v1/hookahs/h1/finish', undefined, { reason: 'guest_left' }],
      ['GET', '/api/v1/halls/hall-1/state', undefined, undefined],
    ]);
  });
});
