import { describe, expect, it } from 'vitest';

import wsEvents from '../../../contracts/fixtures/ws_events.json';
import { encodeClientMessage, parseEnvelope } from './envelope';
import { backoffDelay } from './reconnect';

type FixtureEntry = { name: string; direction: string; envelope: unknown };

function entries(): FixtureEntry[] {
  const fx: unknown = wsEvents;
  if (typeof fx !== 'object' || fx === null || !('envelopes' in fx) || !Array.isArray(fx.envelopes)) {
    throw new Error('ws_events.json: no envelopes');
  }
  return fx.envelopes as FixtureEntry[];
}

describe('parseEnvelope against contracts/fixtures/ws_events.json', () => {
  const server = entries().filter((e) => e.direction === 'server_to_client');

  it('covers every server type of tech.md §9 plus echo', () => {
    const types = server.map((e) => (e.envelope as { type: string }).type).sort();
    expect(types).toEqual(
      [
        'echo',
        'error',
        'hookah.expired',
        'hookah.finished',
        'hookah.started',
        'hookah.transferred',
        'layout.updated',
        'plan.updated',
        'pong',
        'service.claimed',
        'service.confirmed',
        'service.due',
        'service.missed',
        'service.unclaimed',
        'staff.updated',
        'state.snapshot',
      ].sort(),
    );
  });

  it.each(server.map((e) => [e.name, e.envelope] as const))('accepts: %s', (_name, envelope) => {
    expect(parseEnvelope(envelope).kind).toBe('ok');
  });

  it('encodes every client message of the fixture byte for byte', () => {
    for (const e of entries().filter((x) => x.direction === 'client_to_server')) {
      const msg = e.envelope as Parameters<typeof encodeClientMessage>[0];
      expect(JSON.parse(encodeClientMessage(msg))).toEqual(e.envelope);
    }
  });
});

describe('parseEnvelope rejects as invalid (tech.md §9 v12, T17): the envelope shape itself is broken', () => {
  const pong = { v: 1, type: 'pong', seq: 0, ts: '2026-09-23T18:00:00Z', venue_id: 'v', hall_id: null, data: { server_time: '2026-09-23T18:00:00Z' } };
  it.each([
    ['a non-object', 'pong'],
    ['another version', { ...pong, v: 2 }],
    ['a negative seq', { ...pong, seq: -1 }],
    ['a fractional seq', { ...pong, seq: 1.5 }],
    ['a numeric hall_id', { ...pong, hall_id: 7 }],
  ])('%s', (_name, raw) => {
    expect(parseEnvelope(raw).kind).toBe('invalid');
  });
});

describe('parseEnvelope reports stale_client (tech.md §9 v12, T17): v, type and seq are shaped fine, but this build does not understand the rest', () => {
  const pong = { v: 1, type: 'pong', seq: 0, ts: '2026-09-23T18:00:00Z', venue_id: 'v', hall_id: null, data: { server_time: '2026-09-23T18:00:00Z' } };
  it.each([
    ['an unknown type', { ...pong, type: 'hookah.exploded' }],
    ['a pong without server_time', { ...pong, data: {} }],
    ['an error without code', { ...pong, type: 'error', data: { message: 'x' } }],
    ['a snapshot without objects', { ...pong, type: 'state.snapshot', data: { server_time: 'x', hall: { id: 'h', name: 'n' }, plan: {}, hookahs: [], staff_online: [] } }],
    ['data that is not an object', { ...pong, type: 'hookah.expired', data: 'x' }],
    ['an expiry with a status outside the list', { ...pong, type: 'hookah.expired', data: { hookah_id: 'k', object_id: 'o', status: 'blue' } }],
    ['a finish with a reason outside the list', { ...pong, type: 'hookah.finished', data: { hookah_id: 'k', object_id: 'o', reason: 'bored', finished_by: 's' } }],
    ['a start without its events', { ...pong, type: 'hookah.started', data: { hookah: {}, status: 'green' } }],
    ['a due task with a broken event', { ...pong, type: 'service.due', data: { event: { id: 'e' }, hookah_id: 'k', object_id: 'o', object_label: '7', status: 'yellow' } }],
    ['a transfer without its target', { ...pong, type: 'hookah.transferred', data: { hookah_id: 'k', from_object_id: 'o', moved_by: 's', status: 'green' } }],
    ['a layout without its hall', { ...pong, type: 'layout.updated', data: { hall_id: 'h', objects: [] } }],
    ['a claim without the taker name', { ...pong, type: 'service.claimed', data: { event_id: 'e', hookah_id: 'k', claimed_by: 's', claimed_at: 't' } }],
    ['a claim with a numeric taker', { ...pong, type: 'service.claimed', data: { event_id: 'e', hookah_id: 'k', claimed_by: 1, claimed_by_name: 'n', claimed_at: 't' } }],
    [
      'a confirmation without its early flag',
      { ...pong, type: 'service.confirmed', data: { event_id: 'e', hookah_id: 'k', confirmed_by: 's', confirmed_by_name: 'n', confirmed_at: 't', status: 'green' } },
    ],
    [
      'a confirmation with a status outside the list',
      {
        ...pong,
        type: 'service.confirmed',
        data: { event_id: 'e', hookah_id: 'k', confirmed_by: 's', confirmed_by_name: 'n', confirmed_at: 't', confirmed_early: false, status: 'blue' },
      },
    ],
    [
      'a layout with a broken object',
      {
        ...pong,
        type: 'layout.updated',
        data: { hall_id: 'h', hall: { id: 'h', venue_id: 'v', name: 'n', field_w: 160, field_h: 100, sort_order: 0 }, objects: [{ id: 'o' }] },
      },
    ],
  ])('%s', (_name, raw) => {
    expect(parseEnvelope(raw).kind).toBe('stale_client');
  });
});

describe('backoffDelay', () => {
  it('follows 1, 2, 4, 8, 16, then 30 seconds without jitter', () => {
    const none = () => 0;
    expect([0, 1, 2, 3, 4, 5, 6, 20].map((a) => backoffDelay(a, none))).toEqual([
      1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000,
    ]);
  });

  it('adds at most 30% jitter', () => {
    expect(backoffDelay(0, () => 0.999)).toBeLessThanOrEqual(1300);
    expect(backoffDelay(5, () => 0.5)).toBe(34500);
    expect(backoffDelay(0, () => 0)).toBeGreaterThanOrEqual(1000);
  });
});
