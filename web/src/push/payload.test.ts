import { describe, expect, it } from 'vitest';

import { parsePushPayload, resolveDeepLink } from './payload';

const eventId = '6f1c2a1e-3b0d-4a55-9c2f-0d8e7b6a5c41';
const hookahId = '0b7e5b1c-2f4d-4c8e-a1d3-5e6f7a8b9c0d';
const objectId = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const hallId = '1d2c3b4a-5f6e-4d7c-8b9a-0f1e2d3c4b5a';

// The example payload of tech.md §10 with concrete ids.
function contractPayload(): Record<string, unknown> {
  return {
    title: 'Стол 15',
    body: 'Стряхните угли',
    tag: `event-${eventId}`,
    renotify: true,
    data: {
      event_id: eventId,
      hookah_id: hookahId,
      object_id: objectId,
      hall_id: hallId,
      kind: 'shake',
      due_at: '2026-09-23T18:15:00Z',
      deep_link: `/hall/${hallId}/object/${objectId}`,
    },
    actions: [
      { action: 'claim', title: 'Беру' },
      { action: 'confirm', title: 'Выполнено' },
    ],
  };
}

function withData(patch: Record<string, unknown>): Record<string, unknown> {
  const payload = contractPayload();
  return { ...payload, data: { ...(payload.data as Record<string, unknown>), ...patch } };
}

function withoutData(key: string): Record<string, unknown> {
  const payload = contractPayload();
  const data = { ...(payload.data as Record<string, unknown>) };
  delete data[key];
  return { ...payload, data };
}

function without(key: string): Record<string, unknown> {
  const payload = contractPayload();
  delete payload[key];
  return payload;
}

describe('parsePushPayload', () => {
  it('accepts the payload of tech.md §10 with every field', () => {
    expect(parsePushPayload(contractPayload())).toEqual(contractPayload());
  });

  it('accepts a payload without actions, because iOS shows none', () => {
    const parsed = parsePushPayload(without('actions'));
    expect(parsed).not.toBeNull();
    expect(parsed?.actions).toBeUndefined();
  });

  it('accepts every event kind of tech.md §11', () => {
    for (const kind of ['check', 'shake', 'replace', 'bowl', 'expire', 'custom']) {
      expect(parsePushPayload(withData({ kind }))?.data.kind).toBe(kind);
    }
  });

  it('accepts due_at with fractional seconds and an offset, as Go marshals time', () => {
    expect(parsePushPayload(withData({ due_at: '2026-09-23T23:15:00.123456789+05:00' }))).not.toBeNull();
  });

  it('drops fields outside the contract', () => {
    const input = withData({ extra: 1 });
    input.image = '/x.png';
    expect(parsePushPayload(input)).toEqual(contractPayload());
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'Стол 15'],
    ['a number', 15],
    ['an array', [contractPayload()]],
  ])('rejects %s', (_name, input) => {
    expect(parsePushPayload(input)).toBeNull();
  });

  it.each(['title', 'body', 'tag', 'renotify', 'data'])('rejects a payload without %s', (key) => {
    expect(parsePushPayload(without(key))).toBeNull();
  });

  it('rejects an empty title', () => {
    expect(parsePushPayload({ ...contractPayload(), title: '' })).toBeNull();
  });

  it('rejects a non-string body', () => {
    expect(parsePushPayload({ ...contractPayload(), body: 42 })).toBeNull();
  });

  it('rejects a tag that is not event-<event_id>, so one notification stays per event', () => {
    expect(parsePushPayload({ ...contractPayload(), tag: 'event-another' })).toBeNull();
    expect(parsePushPayload({ ...contractPayload(), tag: eventId })).toBeNull();
    expect(parsePushPayload({ ...contractPayload(), tag: `event-${eventId} ` })).toBeNull();
  });

  it('rejects renotify other than true, so a repeat alerts the master again', () => {
    expect(parsePushPayload({ ...contractPayload(), renotify: false })).toBeNull();
    expect(parsePushPayload({ ...contractPayload(), renotify: 'true' })).toBeNull();
  });

  it.each(['event_id', 'hookah_id', 'object_id', 'hall_id', 'kind', 'due_at', 'deep_link'])(
    'rejects data without %s',
    (key) => {
      expect(parsePushPayload(withoutData(key))).toBeNull();
    },
  );

  it.each(['event_id', 'hookah_id', 'object_id', 'hall_id'])('rejects a %s that is not a uuid', (key) => {
    const payload = withData({ [key]: 'table-15' });
    if (key === 'event_id') {
      payload.tag = 'event-table-15';
    }
    expect(parsePushPayload(payload)).toBeNull();
  });

  it('rejects an unknown event kind', () => {
    expect(parsePushPayload(withData({ kind: 'smoke' }))).toBeNull();
  });

  it('rejects a due_at that is not RFC 3339', () => {
    expect(parsePushPayload(withData({ due_at: '1' }))).toBeNull();
    expect(parsePushPayload(withData({ due_at: '2026-09-23 18:15' }))).toBeNull();
    expect(parsePushPayload(withData({ due_at: 1_790_000_000 }))).toBeNull();
  });

  it('rejects a non-string deep link', () => {
    expect(parsePushPayload(withData({ deep_link: 15 }))).toBeNull();
  });

  it('rejects malformed actions instead of showing buttons the app cannot handle', () => {
    expect(parsePushPayload({ ...contractPayload(), actions: 'claim' })).toBeNull();
    expect(parsePushPayload({ ...contractPayload(), actions: [{ action: 'claim' }] })).toBeNull();
    expect(parsePushPayload({ ...contractPayload(), actions: [{ title: 'Беру' }] })).toBeNull();
    expect(parsePushPayload({ ...contractPayload(), actions: [null] })).toBeNull();
  });
});

describe('resolveDeepLink', () => {
  const origin = 'https://timer.example.kz';

  it('resolves a relative path against the app origin', () => {
    expect(resolveDeepLink(`/hall/${hallId}/object/${objectId}`, origin)).toBe(
      `${origin}/hall/${hallId}/object/${objectId}`,
    );
  });

  it('keeps the query and the hash', () => {
    expect(resolveDeepLink('/hall/1/tasks?sort=due#top', origin)).toBe(`${origin}/hall/1/tasks?sort=due#top`);
  });

  it('accepts an origin with a trailing slash', () => {
    expect(resolveDeepLink('/settings/profile', `${origin}/`)).toBe(`${origin}/settings/profile`);
  });

  it.each([
    ['an absolute url to another site', 'https://evil.example/hall/1'],
    ['an absolute url to the same site', `${origin}/hall/1`],
    ['a protocol-relative url', '//evil.example/hall/1'],
    ['a backslash trick', '/\\evil.example/hall/1'],
    ['a javascript url', 'javascript:alert(1)'],
    ['a data url', 'data:text/html,<p>x</p>'],
    ['a path without a leading slash', 'hall/1'],
    ['an empty string', ''],
  ])('falls back to the root for %s', (_name, deepLink) => {
    expect(resolveDeepLink(deepLink, origin)).toBe(`${origin}/`);
  });

  it('falls back to a bare root when the origin itself is unusable', () => {
    expect(resolveDeepLink('/hall/1', 'not an origin')).toBe('/');
  });
});
