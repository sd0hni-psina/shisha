import { ApiError } from '../../api/errors';
import type { HallObject, LayoutInput, ObjectInput, ObjectPatch } from '../../api/types';
import { dropCreated, dropPatched, dropPlaced, dropRemoved, savePlan, type Edits } from '../../domain/layout';
import type { LayoutAnswer } from '../../store/reducer';

/** The endpoints a save calls; the screen passes src/api/endpoints, tests a fake. */
export type SaveApi = {
  deleteObject: (objectId: string) => Promise<void>;
  updateObject: (objectId: string, patch: ObjectPatch) => Promise<HallObject>;
  createObject: (hallId: string, body: ObjectInput) => Promise<HallObject>;
  placeObjects: (hallId: string, body: LayoutInput) => Promise<HallObject[]>;
};

export type SaveResult = {
  /** What is still unsent: empty after a full save. */
  edits: Edits;
  /** The failure that stopped the save, or null. */
  error: unknown;
  /** Server ids of the objects the save created, by their temporary ids. */
  created: Record<string, string>;
};

/**
 * Sends a draft in the order of tech.md §12 v5: DELETE, PATCH, POST, then one PUT with the geometry of
 * every moved object. The first failure stops it. Each success leaves the draft and reaches the map
 * through onAnswer, so what was sent stays sent and only the rest waits for the next try.
 */
export async function saveDraft(hallId: string, base: readonly HallObject[], edits: Edits, api: SaveApi, onAnswer: (a: LayoutAnswer) => void): Promise<SaveResult> {
  const plan = savePlan(base, edits);
  let rest = edits;
  const created: Record<string, string> = {};
  try {
    for (const id of plan.remove) {
      try {
        await api.deleteObject(id);
      } catch (err) {
        // Gone already, removed by another admin: what the draft wanted is true.
        if (!(err instanceof ApiError && err.code === 'not_found')) {
          throw err;
        }
      }
      rest = dropRemoved(rest, id);
      onAnswer({ remove: [id] });
    }
    for (const { id, body } of plan.patch) {
      const saved = await api.updateObject(id, body);
      rest = dropPatched(rest, id);
      onAnswer({ upsert: [saved] });
    }
    for (const { tempId, body } of plan.create) {
      const saved = await api.createObject(hallId, body);
      rest = dropCreated(rest, tempId);
      created[tempId] = saved.id;
      onAnswer({ upsert: [saved] });
    }
    if (plan.layout.length > 0) {
      const placed = await api.placeObjects(hallId, { objects: plan.layout });
      rest = dropPlaced(rest, plan.layout.map((g) => g.id));
      onAnswer({ upsert: placed });
    }
    return { edits: rest, error: null, created };
  } catch (err) {
    return { edits: rest, error: err, created };
  }
}
