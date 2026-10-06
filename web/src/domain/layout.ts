// Pure logic of the layout editor (tech.md §12 v5): the draft of edits over the server objects, the
// requests that save it, label and overlap checks, placement of new objects. No React, no network.
import type { HallObject, ObjectGeometry, ObjectInput, ObjectKind, ObjectPatch, Shape } from '../api/types';

// Limits of tech.md §8 v5; the server checks the same ones.
export const LABEL_MAX = 8;
export const SIZE_MIN = 1;
export const SIZE_MAX = 60;
export const SEATS_MAX = 30;
export const ROTATION_STEP = 15;
export const ROTATION_MAX = 345;
export const FIELD_MIN = 40;
export const FIELD_MAX = 400;
export const FIELD_STEP = 10;
export const HALL_NAME_MAX = 40;
export const SORT_ORDER_MAX = 999;
/** How far a duplicate lands from its original, in field units. */
export const DUPLICATE_OFFSET = 2;

export type Point = { x: number; y: number };
export type Field = { w: number; h: number };

/** Tables and bar seats hold a hookah; partitions do not (tech.md §6). */
export const serviceable = (kind: ObjectKind): boolean => kind !== 'partition';

/** Snaps an angle to the 15° step of the editor and keeps it in [0, 360). */
export function snapRotation(deg: number, step = ROTATION_STEP): number {
  if (!Number.isFinite(deg)) {
    return 0;
  }
  const snapped = Math.round(deg / step) * step;
  return (((snapped % 360) + 360) % 360) + 0;
}

const NUMERIC = /^\d+$/;
const BAR_PREFIX = 'Б';
const BAR = /^Б(\d+)$/;

/**
 * The label a new object of this kind gets: the largest numeric table label plus one, "Б" and the next
 * number for a bar seat, nothing for a partition.
 */
export function nextLabel(objects: readonly HallObject[], kind: ObjectKind): string {
  if (kind === 'partition') {
    return '';
  }
  let max = 0;
  for (const o of objects) {
    const label = o.label.trim();
    if (kind === 'table' && serviceable(o.kind) && NUMERIC.test(label)) {
      max = Math.max(max, Number(label));
    }
    const bar = kind === 'bar_seat' ? BAR.exec(label) : null;
    if (bar?.[1] !== undefined) {
      max = Math.max(max, Number(bar[1]));
    }
  }
  return kind === 'bar_seat' ? `${BAR_PREFIX}${max + 1}` : String(max + 1);
}

// --- Draft -----------------------------------------------------------------------------------------

/**
 * Edits lie over the server objects instead of copying them, so a save by another admin in a different
 * object is never rolled back by this draft (tech.md §12 v5).
 */
export type Edits = {
  /** New objects, with temporary ids until the server gives real ones. */
  added: HallObject[];
  /** Changed fields of server objects; only values that differ from the server stay. */
  changed: Record<string, ObjectPatch>;
  /** Server objects to archive. */
  removed: string[];
};

export const NO_EDITS: Edits = { added: [], changed: {}, removed: [] };

const PATCH_KEYS = ['label', 'shape', 'x', 'y', 'w', 'h', 'rotation', 'seats'] as const;
const GEOMETRY_KEYS = ['x', 'y', 'w', 'h', 'rotation'] as const;
const PROPERTY_KEYS = ['label', 'shape', 'seats'] as const;
type PatchKey = (typeof PATCH_KEYS)[number];

function pick(patch: ObjectPatch, keys: readonly PatchKey[]): ObjectPatch {
  const out: ObjectPatch = {};
  for (const k of keys) {
    if (patch[k] !== undefined) {
      Object.assign(out, { [k]: patch[k] });
    }
  }
  return out;
}

const isEmpty = (p: ObjectPatch | undefined): boolean => p === undefined || Object.keys(p).length === 0;

/** What the editor shows: server objects without the removed ones, with the changes, plus the new ones. */
export function applyEdits(base: readonly HallObject[], e: Edits): HallObject[] {
  const removed = new Set(e.removed);
  const shown = base.filter((o) => !removed.has(o.id)).map((o) => ({ ...o, ...e.changed[o.id] }));
  return [...shown, ...e.added];
}

export function addObject(e: Edits, o: HallObject): Edits {
  return { ...e, added: [...e.added, o] };
}

/** Changes fields of one object. Values that match the server again drop out of the draft. */
export function updateObject(base: readonly HallObject[], e: Edits, id: string, patch: ObjectPatch): Edits {
  if (e.added.some((o) => o.id === id)) {
    return { ...e, added: e.added.map((o) => (o.id === id ? { ...o, ...patch } : o)) };
  }
  const server = base.find((o) => o.id === id);
  if (server === undefined || e.removed.includes(id)) {
    return e;
  }
  const merged: ObjectPatch = { ...e.changed[id], ...patch };
  const diff: ObjectPatch = {};
  for (const k of PATCH_KEYS) {
    if (merged[k] !== undefined && merged[k] !== server[k]) {
      Object.assign(diff, { [k]: merged[k] });
    }
  }
  const changed = { ...e.changed };
  if (isEmpty(diff)) {
    delete changed[id];
  } else {
    changed[id] = diff;
  }
  return { ...e, changed };
}

export function removeObject(e: Edits, id: string): Edits {
  if (e.added.some((o) => o.id === id)) {
    return { ...e, added: e.added.filter((o) => o.id !== id) };
  }
  const changed = { ...e.changed };
  delete changed[id];
  return { ...e, changed, removed: e.removed.includes(id) ? e.removed : [...e.removed, id] };
}

/** "N правок": objects the draft adds, changes or removes. Edits of objects gone from the server do not count. */
export function editCount(base: readonly HallObject[], e: Edits): number {
  const ids = new Set(base.map((o) => o.id));
  const removed = e.removed.filter((id) => ids.has(id));
  const changed = Object.keys(e.changed).filter((id) => ids.has(id) && !removed.includes(id) && !isEmpty(e.changed[id]));
  return e.added.length + removed.length + changed.length;
}

/** The requests that save a draft, in the order of tech.md §12 v5. */
export type SavePlan = {
  remove: string[];
  patch: { id: string; body: ObjectPatch }[];
  create: { tempId: string; body: ObjectInput }[];
  layout: ObjectGeometry[];
};

export function savePlan(base: readonly HallObject[], e: Edits): SavePlan {
  const byId = new Map(base.map((o) => [o.id, o]));
  const remove = e.removed.filter((id) => byId.has(id));
  const patch: SavePlan['patch'] = [];
  const layout: ObjectGeometry[] = [];
  for (const [id, change] of Object.entries(e.changed)) {
    const server = byId.get(id);
    if (server === undefined || remove.includes(id)) {
      continue;
    }
    const props = pick(change, PROPERTY_KEYS);
    if (!isEmpty(props)) {
      patch.push({ id, body: props });
    }
    if (!isEmpty(pick(change, GEOMETRY_KEYS))) {
      const o = { ...server, ...change };
      layout.push({ id, x: o.x, y: o.y, w: o.w, h: o.h, rotation: o.rotation });
    }
  }
  const create = e.added.map((o) => ({
    tempId: o.id,
    body: { kind: o.kind, label: o.label, shape: o.shape, x: o.x, y: o.y, w: o.w, h: o.h, rotation: o.rotation, seats: o.seats },
  }));
  return { remove, patch, create, layout };
}

// After a request succeeds its part leaves the draft, so a failure later keeps only what is unsent.

export function dropRemoved(e: Edits, id: string): Edits {
  return { ...e, removed: e.removed.filter((r) => r !== id) };
}

export function dropCreated(e: Edits, tempId: string): Edits {
  return { ...e, added: e.added.filter((o) => o.id !== tempId) };
}

function dropKeys(e: Edits, id: string, keys: readonly PatchKey[]): Edits {
  const current = e.changed[id];
  if (current === undefined) {
    return e;
  }
  const rest: ObjectPatch = { ...current };
  for (const k of keys) {
    delete rest[k];
  }
  const changed = { ...e.changed };
  if (isEmpty(rest)) {
    delete changed[id];
  } else {
    changed[id] = rest;
  }
  return { ...e, changed };
}

export const dropPatched = (e: Edits, id: string): Edits => dropKeys(e, id, PROPERTY_KEYS);

export function dropPlaced(e: Edits, ids: readonly string[]): Edits {
  return ids.reduce((acc, id) => dropKeys(acc, id, GEOMETRY_KEYS), e);
}

// --- Checks before saving --------------------------------------------------------------------------

export type LabelIssue = 'required' | 'length' | 'taken';

/** Label problems the server would refuse: a blank or long label, a label two objects of the hall share. */
export function labelIssues(objects: readonly HallObject[]): Record<string, LabelIssue> {
  const issues: Record<string, LabelIssue> = {};
  const holders = new Map<string, string[]>();
  for (const o of objects) {
    const label = o.label.trim();
    const length = [...label].length;
    if (length > LABEL_MAX) {
      issues[o.id] = 'length';
    } else if (serviceable(o.kind) && length === 0) {
      issues[o.id] = 'required';
    } else if (serviceable(o.kind)) {
      holders.set(label, [...(holders.get(label) ?? []), o.id]);
    }
  }
  for (const ids of holders.values()) {
    if (ids.length > 1) {
      for (const id of ids) {
        issues[id] = 'taken';
      }
    }
  }
  return issues;
}

// --- Overlaps --------------------------------------------------------------------------------------

/** Sides of the polygon a circle is replaced with: inscribed, so touching circles never overlap. */
const CIRCLE_SIDES = 16;
// Shared edges of neighbours (bar seats Б1 and Б2) touch within float noise; that is not an overlap.
const EPSILON = 1e-6;

/** The object's outline in field units, rotated around its center. */
export function outline(o: Pick<HallObject, 'shape' | 'x' | 'y' | 'w' | 'h' | 'rotation'>): Point[] {
  const cx = o.x + o.w / 2;
  const cy = o.y + o.h / 2;
  const local: Point[] =
    o.shape === 'circle'
      ? Array.from({ length: CIRCLE_SIDES }, (_, i) => {
          const a = (2 * Math.PI * i) / CIRCLE_SIDES;
          return { x: (o.w / 2) * Math.cos(a), y: (o.h / 2) * Math.sin(a) };
        })
      : [
          { x: -o.w / 2, y: -o.h / 2 },
          { x: o.w / 2, y: -o.h / 2 },
          { x: o.w / 2, y: o.h / 2 },
          { x: -o.w / 2, y: o.h / 2 },
        ];
  const a = (o.rotation * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return local.map((p) => ({ x: cx + p.x * cos - p.y * sin, y: cy + p.x * sin + p.y * cos }));
}

function project(poly: readonly Point[], axis: Point): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const p of poly) {
    const d = p.x * axis.x + p.y * axis.y;
    min = Math.min(min, d);
    max = Math.max(max, d);
  }
  return [min, max];
}

/** Separating axis test of two convex polygons; touching is not overlapping. */
export function polygonsOverlap(a: readonly Point[], b: readonly Point[]): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i += 1) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      if (p === undefined || q === undefined) {
        continue;
      }
      const axis = { x: q.y - p.y, y: p.x - q.x };
      const [minA, maxA] = project(a, axis);
      const [minB, maxB] = project(b, axis);
      const scale = Math.hypot(axis.x, axis.y) || 1;
      if (maxA - minB <= EPSILON * scale || maxB - minA <= EPSILON * scale) {
        return false;
      }
    }
  }
  return true;
}

export type Overlap = readonly [HallObject, HallObject];

/** Pairs of tables and bar seats that overlap; partitions do not take part (tech.md §12 v5). */
export function overlaps(objects: readonly HallObject[]): Overlap[] {
  const served = objects.filter((o) => serviceable(o.kind));
  const outlines = served.map(outline);
  const pairs: Overlap[] = [];
  for (let i = 0; i < served.length; i += 1) {
    for (let j = i + 1; j < served.length; j += 1) {
      const a = served[i];
      const b = served[j];
      const pa = outlines[i];
      const pb = outlines[j];
      if (a !== undefined && b !== undefined && pa !== undefined && pb !== undefined && polygonsOverlap(pa, pb)) {
        pairs.push([a, b]);
      }
    }
  }
  return pairs;
}

// --- New objects -----------------------------------------------------------------------------------

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Where an object of w×h centered on the point stands: snapped to the grid and inside the field. */
export function placeCentered(center: Point, w: number, h: number, field: Field): Point {
  return {
    x: clamp(Math.round(center.x - w / 2), 0, Math.max(0, field.w - w)),
    y: clamp(Math.round(center.y - h / 2), 0, Math.max(0, field.h - h)),
  };
}

/** Moves an object back inside the field after its size changed; null when it already fits. */
export function keepInside(o: Pick<HallObject, 'x' | 'y' | 'w' | 'h'>, field: Field): Point | null {
  const x = clamp(o.x, 0, Math.max(0, field.w - o.w));
  const y = clamp(o.y, 0, Math.max(0, field.h - o.h));
  return x === o.x && y === o.y ? null : { x, y };
}

const DEFAULTS: Record<ObjectKind, { shape: Shape; w: number; h: number; seats: number }> = {
  table: { shape: 'rect', w: 8, h: 6, seats: 4 },
  bar_seat: { shape: 'rect', w: 16, h: 8, seats: 1 },
  partition: { shape: 'rect', w: 20, h: 2, seats: 0 },
};

/** A new object from the tool rail, centered where the admin is looking. */
export function newObject(id: string, hallId: string, kind: ObjectKind, shown: readonly HallObject[], center: Point, field: Field): HallObject {
  const d = DEFAULTS[kind];
  return { id, hall_id: hallId, kind, label: nextLabel(shown, kind), shape: d.shape, ...placeCentered(center, d.w, d.h, field), w: d.w, h: d.h, rotation: 0, seats: d.seats };
}

/** A copy two units down and right with the next label of its kind. */
export function duplicateObject(id: string, source: HallObject, shown: readonly HallObject[], field: Field): HallObject {
  return {
    ...source,
    id,
    label: nextLabel(shown, source.kind),
    x: clamp(source.x + DUPLICATE_OFFSET, 0, Math.max(0, field.w - source.w)),
    y: clamp(source.y + DUPLICATE_OFFSET, 0, Math.max(0, field.h - source.h)),
  };
}

// --- Shape choice ----------------------------------------------------------------------------------

/** The inspector offers a square besides the two shapes of the contract: a rect with equal sides. */
export type ShapeChoice = 'circle' | 'square' | 'rect';

export function shapeChoice(o: Pick<HallObject, 'shape' | 'w' | 'h'>): ShapeChoice {
  if (o.shape === 'circle') {
    return 'circle';
  }
  return o.w === o.h ? 'square' : 'rect';
}

export function shapePatch(choice: ShapeChoice, o: Pick<HallObject, 'w' | 'h'>): ObjectPatch {
  switch (choice) {
    case 'circle':
      return { shape: 'circle' };
    case 'square':
      return { shape: 'rect', h: o.w };
    case 'rect':
      // A square turned rect would look the same; stretch it so the choice shows.
      return o.w === o.h ? { shape: 'rect', w: Math.min(SIZE_MAX, o.w + 2) } : { shape: 'rect' };
  }
}
