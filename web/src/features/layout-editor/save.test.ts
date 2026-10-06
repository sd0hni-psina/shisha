import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../api/errors';
import type { HallObject, LayoutInput, ObjectInput, ObjectPatch } from '../../api/types';
import { addObject, NO_EDITS, removeObject, updateObject, type Edits } from '../../domain/layout';
import type { LayoutAnswer } from '../../store/reducer';
import { saveDraft, type SaveApi } from './save';

const obj = (id: string, over: Partial<HallObject> = {}): HallObject => ({
  id, hall_id: 'h', kind: 'table', label: id, shape: 'rect', x: 0, y: 0, w: 8, h: 6, rotation: 0, seats: 4, ...over,
});

const base = [obj('1'), obj('2'), obj('3'), obj('4')];

function draft(): Edits {
  let e: Edits = NO_EDITS;
  e = removeObject(e, '4');
  e = updateObject(base, e, '1', { label: '11', x: 5 });
  e = updateObject(base, e, '2', { rotation: 30 });
  e = addObject(e, obj('new-1', { label: '5', x: 40 }));
  return e;
}

function fakeApi(fail?: string): { api: SaveApi; calls: string[] } {
  const calls: string[] = [];
  const step = (name: string) => {
    calls.push(name);
    if (name === fail) {
      throw new ApiError(409, 'table_busy', 'busy', null);
    }
  };
  const api: SaveApi = {
    deleteObject: vi.fn(async (id: string) => step(`DELETE ${id}`)),
    updateObject: vi.fn(async (id: string, patch: ObjectPatch) => {
      step(`PATCH ${id} ${JSON.stringify(patch)}`);
      return { ...obj(id), ...patch };
    }),
    createObject: vi.fn(async (_hall: string, body: ObjectInput) => {
      step(`POST ${body.label}`);
      return { id: 'srv-5', hall_id: 'h', ...body };
    }),
    placeObjects: vi.fn(async (_hall: string, body: LayoutInput) => {
      step(`PUT ${body.objects.map((g) => g.id).join(',')}`);
      return body.objects.map((g) => ({ ...obj(g.id), ...g }));
    }),
  };
  return { api, calls };
}

// tech.md §12 v5: the order of the save and one batch for every moved object.
describe('saveDraft', () => {
  it('sends removals, property changes, new objects and one geometry batch, in this order', async () => {
    const { api, calls } = fakeApi();
    const answers: LayoutAnswer[] = [];
    const res = await saveDraft('h', base, draft(), api, (a) => answers.push(a));
    expect(calls).toEqual(['DELETE 4', 'PATCH 1 {"label":"11"}', 'POST 5', 'PUT 1,2']);
    expect(res).toEqual({ edits: NO_EDITS, error: null, created: { 'new-1': 'srv-5' } });
    expect(answers).toHaveLength(4);
    expect(answers[0]).toEqual({ remove: ['4'] });
  });

  it('stops at the first failure and keeps only the unsent edits', async () => {
    const { api, calls } = fakeApi('POST 5');
    const res = await saveDraft('h', base, draft(), api, () => undefined);
    expect(calls).toEqual(['DELETE 4', 'PATCH 1 {"label":"11"}', 'POST 5']);
    expect(res.error).toBeInstanceOf(ApiError);
    expect(res.edits.removed).toEqual([]);
    expect(res.edits.changed).toEqual({ '1': { x: 5 }, '2': { rotation: 30 } });
    expect(res.edits.added.map((o) => o.id)).toEqual(['new-1']);
  });

  it('keeps everything when the first request fails', async () => {
    const { api } = fakeApi('DELETE 4');
    const res = await saveDraft('h', base, draft(), api, () => undefined);
    expect(res.edits).toEqual(draft());
  });

  it('takes an object another admin already removed as removed', async () => {
    const { api, calls } = fakeApi();
    vi.mocked(api.deleteObject).mockRejectedValueOnce(new ApiError(404, 'not_found', 'gone', null));
    const res = await saveDraft('h', base, removeObject(NO_EDITS, '4'), api, () => undefined);
    expect(res).toEqual({ edits: NO_EDITS, error: null, created: {} });
    expect(calls).toEqual([]);
  });

  it('sends nothing for an empty draft', async () => {
    const { api, calls } = fakeApi();
    expect(await saveDraft('h', base, NO_EDITS, api, () => undefined)).toEqual({ edits: NO_EDITS, error: null, created: {} });
    expect(calls).toEqual([]);
  });
});
