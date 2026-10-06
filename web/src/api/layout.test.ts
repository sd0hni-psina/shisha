import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import layoutFixture from '../../../contracts/fixtures/layout.json';
import { setAccessToken } from './client';
import { createHall, createObject, decodeHall, decodeHallObject, decodeHallObjects, deleteObject, placeObjects, updateObject } from './endpoints';

const fx = layoutFixture as { hall: unknown; object: unknown; layout: unknown };
type Loose = Record<string, unknown>;

// Client half of the layout contract test; the server checks its live answers against the same file.
describe('layout decoders against contracts/fixtures/layout.json', () => {
  it('accepts every answer of the fixture and keeps every field', () => {
    expect(decodeHall(fx.hall)).toEqual(fx.hall);
    expect(decodeHallObject(fx.object)).toEqual(fx.object);
    expect(decodeHallObjects(fx.layout)).toEqual(fx.layout);
  });

  it.each([
    ['a kind outside the list', { kind: 'sofa' }],
    ['a shape outside the list', { shape: 'star' }],
    ['a fractional coordinate', { x: 1.5 }],
    ['a missing label', { label: undefined }],
    ['a numeric label', { label: 7 }],
  ])('rejects an object with %s', (_name, change) => {
    expect(() => decodeHallObject({ ...(fx.object as Loose), ...change })).toThrow();
  });

  it('rejects a layout that is not a list', () => {
    expect(() => decodeHallObjects(fx.object)).toThrow();
  });
});

describe('layout endpoints', () => {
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

  const answer = (status: number, body?: unknown) =>
    fetchMock.mockResolvedValueOnce(new Response(body === undefined ? null : JSON.stringify(body), { status }));
  const sent = () => fetchMock.mock.calls.map((c): unknown[] => [c[1]?.method, c[0], c[1]?.body === undefined ? undefined : (JSON.parse(c[1].body as string) as unknown)]);

  it('sends each request to its route of tech.md §8', async () => {
    answer(201, fx.hall);
    answer(201, fx.object);
    answer(200, fx.object);
    answer(204);
    answer(200, fx.layout);
    const hall = { name: 'Терраса', field_w: 160, field_h: 100, sort_order: 2 };
    const object = { kind: 'table' as const, label: '19', shape: 'rect' as const, x: 80, y: 76, w: 8, h: 6, rotation: 0, seats: 4 };
    const batch = { objects: [{ id: 'o1', x: 42, y: 42, w: 10, h: 6, rotation: 30 }] };

    await expect(createHall(hall)).resolves.toEqual(fx.hall);
    await expect(createObject('h1', object)).resolves.toEqual(fx.object);
    await updateObject('o1', { label: '20' });
    await expect(deleteObject('o1')).resolves.toBeUndefined();
    await expect(placeObjects('h1', batch)).resolves.toEqual(fx.layout);

    expect(sent()).toEqual([
      ['POST', '/api/v1/halls', hall],
      ['POST', '/api/v1/halls/h1/objects', object],
      ['PATCH', '/api/v1/objects/o1', { label: '20' }],
      ['DELETE', '/api/v1/objects/o1', undefined],
      ['PUT', '/api/v1/halls/h1/layout', batch],
    ]);
  });
});
