// Pure geometry of the hall map (tech.md §7 "Система координат планировки", §12 sizes, "Дым" mockup).
// Field units: origin top-left, 1 unit grid. A viewport is the visible part of the field in units;
// unitPx is how many screen pixels one unit takes.
import type { ObjectKind, Shape } from '../api/types';
import type { StatusShape } from './tokens';

export type Viewport = { x: number; y: number; w: number; h: number };
export type Size = { w: number; h: number };
export type Point = { x: number; y: number };
export type ZoomLimits = { minW: number; maxW: number };

/** Mirrors --label-min: an object label is never smaller on screen (tech.md §12). */
export const LABEL_MIN_PX = 12;
/** Closest zoom, relative to the fitted field. */
export const MAX_ZOOM = 4;

// Numbers of the mockup's map renderer, in screen px unless noted.
const STROKE_PX = 1.6;
const BADGE_MIN_PX = 30;
const STOOLS_MIN_PX = 14;
const PIP_PX = 4.5;
const PIP_MIN_UNITS = 1.2;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The viewport that shows the whole field, centered, with the container's aspect ratio. */
export function fitViewport(fieldW: number, fieldH: number, container: Size | null): Viewport {
  if (container === null || container.w <= 0 || container.h <= 0) {
    return { x: 0, y: 0, w: fieldW, h: fieldH };
  }
  const unitPx = Math.min(container.w / fieldW, container.h / fieldH);
  const w = container.w / unitPx;
  const h = container.h / unitPx;
  return { x: (fieldW - w) / 2, y: (fieldH - h) / 2, w, h };
}

/** Keeps the viewport over the field; an axis where the viewport is larger than the field is centered. */
export function clampViewport(vp: Viewport, fieldW: number, fieldH: number): Viewport {
  const axis = (pos: number, size: number, field: number) =>
    size >= field ? (field - size) / 2 : clamp(pos, 0, field - size);
  return { x: axis(vp.x, vp.w, fieldW), y: axis(vp.y, vp.h, fieldH), w: vp.w, h: vp.h };
}

export function zoomLimits(fit: Viewport): ZoomLimits {
  return { minW: fit.w / MAX_ZOOM, maxW: fit.w };
}

/** An object's footprint, as much as the touch-target math of tech.md §12 v12 (P7) needs. */
export type ObjectFootprint = { kind: ObjectKind; x: number; y: number; w: number; h: number };

/** Field-unit bounding box of every table and bar seat; partitions never grow it. Null with none. */
function objectsBounds(objects: readonly ObjectFootprint[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const o of objects) {
    if (o.kind === 'partition') {
      continue;
    }
    minX = Math.min(minX, o.x);
    minY = Math.min(minY, o.y);
    maxX = Math.max(maxX, o.x + o.w);
    maxY = Math.max(maxY, o.y + o.h);
  }
  return minX === Infinity ? null : { minX, minY, maxX, maxY };
}

/** Shortest side among tables and bar seats, in field units; Infinity with none. */
function shortestSide(objects: readonly ObjectFootprint[]): number {
  let shortest = Infinity;
  for (const o of objects) {
    if (o.kind !== 'partition') {
      shortest = Math.min(shortest, o.w, o.h);
    }
  }
  return shortest;
}

/** Below this, a table or bar seat reads as a blur under a thumb (tech.md §12 v12, P7). */
const TINY_OBJECT_PX = 32;

/**
 * The starting viewport (tech.md §12 v12, P7): fitViewport's whole-field fit, unless it would render
 * the shortest table or bar seat under TINY_OBJECT_PX, in which case the viewport instead fits the
 * height of the zone that holds every table and bar seat, centered on it, capped at the same
 * MAX_ZOOM a pinch could reach. A field with a lot of empty margin around a tight cluster of tables
 * then starts already close enough to tap without a pinch first, but a cluster tiny next to a huge
 * field does not start zoomed in far past what the master could ever reach by hand. Only the very
 * first, unzoomed view changes; zoomLimits and the "whole field" fit (landscape's fit prop) keep
 * using fitViewport itself.
 */
export function fitViewportForTouch(fieldW: number, fieldH: number, objects: readonly ObjectFootprint[], container: Size | null): Viewport {
  const wholeField = fitViewport(fieldW, fieldH, container);
  if (container === null || container.w <= 0 || container.h <= 0) {
    return wholeField;
  }
  const unitPx = container.w / wholeField.w;
  if (shortestSide(objects) * unitPx >= TINY_OBJECT_PX) {
    return wholeField;
  }
  const bounds = objectsBounds(objects);
  if (bounds === null) {
    return wholeField;
  }
  const zoneH = Math.max(1, bounds.maxY - bounds.minY);
  const zoneUnitPx = container.h / zoneH;
  let w = container.w / zoneUnitPx;
  let h = zoneH;
  // A cluster tiny next to a big field would otherwise zoom in far past what a pinch ever could.
  const narrowest = wholeField.w / MAX_ZOOM;
  if (w < narrowest) {
    const scale = narrowest / w;
    w *= scale;
    h *= scale;
  }
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  return clampViewport({ x: cx - w / 2, y: cy - h / 2, w, h }, fieldW, fieldH);
}

/** Zooms by factor (>1 closer) so the anchor stays under the finger; the aspect ratio is kept. */
export function zoomAround(vp: Viewport, factor: number, anchor: Point, limits: ZoomLimits): Viewport {
  if (!Number.isFinite(factor) || factor <= 0) {
    return vp;
  }
  const w = clamp(vp.w / factor, limits.minW, limits.maxW);
  const ratio = w / vp.w;
  return {
    x: anchor.x - (anchor.x - vp.x) * ratio,
    y: anchor.y - (anchor.y - vp.y) * ratio,
    w,
    h: vp.h * ratio,
  };
}

/** 1 at the fitted field, 2 when twice as close; drives the "×1,8" chip. */
export function zoomFactor(vp: Viewport, fieldW: number, fieldH: number): number {
  const fitW = Math.max(fieldW, (fieldH * vp.w) / vp.h);
  return fitW / vp.w;
}

/** Moves the field with the finger: a drag to the right reveals what was on the left. */
export function panByPx(vp: Viewport, dxPx: number, dyPx: number, unitPx: number): Viewport {
  return { ...vp, x: vp.x - dxPx / unitPx, y: vp.y - dyPx / unitPx };
}

/** Container pixel to field units. */
export function screenToField(vp: Viewport, unitPx: number, p: Point): Point {
  return { x: vp.x + p.x / unitPx, y: vp.y + p.y / unitPx };
}

/**
 * Recomputes the viewport for a new container size (rotation between portrait and landscape)
 * keeping the zoom factor and the center, so the master does not lose the spot they were looking at.
 */
export function resizeViewport(vp: Viewport, container: Size, fieldW: number, fieldH: number): Viewport {
  const zoom = zoomFactor(vp, fieldW, fieldH);
  const fit = fitViewport(fieldW, fieldH, container);
  const w = fit.w / zoom;
  const h = fit.h / zoom;
  return { x: vp.x + vp.w / 2 - w / 2, y: vp.y + vp.h / 2 - h / 2, w, h };
}

/** Snaps to the layout grid (1 unit, tech.md §7). Never returns -0. */
export function snapToGrid(v: number, step = 1): number {
  return Math.round(v / step) * step + 0;
}

/** Keeps a whole object inside the field; one larger than the field sticks to the origin. */
export function clampObjectToField(o: { x: number; y: number; w: number; h: number }, fieldW: number, fieldH: number): Point {
  return {
    x: clamp(o.x, 0, Math.max(0, fieldW - o.w)),
    y: clamp(o.y, 0, Math.max(0, fieldH - o.h)),
  };
}

/** Label size in field units that renders at LABEL_MIN_PX on screen at the current zoom. */
export function labelFontSize(unitPx: number): number {
  if (!Number.isFinite(unitPx) || unitPx <= 0) {
    return LABEL_MIN_PX;
  }
  return LABEL_MIN_PX / unitPx;
}

export type Pip =
  | { kind: 'circle'; cx: number; cy: number; r: number }
  | { kind: 'polygon'; points: Point[] };

/** Status pip of size s at (cx, cy): the shape, not only the color, carries the status (tech.md §7). */
export function pipPoints(shape: StatusShape | null, cx: number, cy: number, s: number): Pip | null {
  switch (shape) {
    case 'circle':
      return { kind: 'circle', cx, cy, r: 0.6 * s };
    case 'diamond':
      return {
        kind: 'polygon',
        points: [
          { x: cx, y: cy - 0.75 * s },
          { x: cx + 0.75 * s, y: cy },
          { x: cx, y: cy + 0.75 * s },
          { x: cx - 0.75 * s, y: cy },
        ],
      };
    case 'triangle':
      return {
        kind: 'polygon',
        points: [
          { x: cx, y: cy - 0.72 * s },
          { x: cx + 0.8 * s, y: cy + 0.6 * s },
          { x: cx - 0.8 * s, y: cy + 0.6 * s },
        ],
      };
    case null:
      return null;
  }
}

export type ObjectGeometry = { kind: ObjectKind; shape: Shape; x: number; y: number; w: number; h: number };

export type ObjectLayout = {
  cx: number;
  cy: number;
  rx: number;
  strokeWidth: number;
  labelSize: number;
  labelY: number;
  badgeVisible: boolean;
  badgeSize: number;
  badgeY: number;
  pipSize: number;
  pipX: number;
  pipY: number;
  barLine: { x1: number; y1: number; x2: number; y2: number } | null;
  stools: { cx: number; cy: number; r: number }[];
};

/** Everything ObjectShape draws, in field units, for one object at the given zoom. */
export function objectLayout(o: ObjectGeometry, unitPx: number, hasBadge: boolean): ObjectLayout {
  const cx = o.x + o.w / 2;
  const cy = o.y + o.h / 2;
  const shortPx = Math.min(o.w, o.h) * unitPx;
  const labelSize = labelFontSize(unitPx);
  const badgeVisible = hasBadge && shortPx >= BADGE_MIN_PX;
  const pipSize = Math.max(PIP_PX / unitPx, PIP_MIN_UNITS);
  const isBar = o.kind === 'bar_seat';
  const circle = o.shape === 'circle';

  return {
    cx,
    cy,
    rx: isBar ? 0.6 : Math.min(1.2, o.w / 6),
    strokeWidth: STROKE_PX / unitPx,
    labelSize,
    // With a badge the label moves up and the badge sits under it; a lone label is centered.
    labelY: badgeVisible ? cy - labelSize * 0.12 : cy + labelSize * 0.36,
    badgeVisible,
    badgeSize: labelSize * 0.92,
    badgeY: cy + labelSize * 1.02,
    pipSize,
    pipX: circle ? cx + o.w * 0.3 : o.x + o.w - pipSize * 1.05,
    pipY: circle ? cy - o.h * 0.3 : o.y + pipSize * 1.05,
    barLine: isBar ? { x1: o.x + 0.8, y1: o.y + o.h - 2, x2: o.x + o.w - 0.8, y2: o.y + o.h - 2 } : null,
    stools:
      isBar && shortPx >= STOOLS_MIN_PX
        ? [0, 1, 2].map((i) => ({ cx: o.x + (o.w * (i + 0.5)) / 3, cy: o.y + o.h + 2.2, r: Math.max(0.9, 5 / unitPx) }))
        : [],
  };
}

// --- Editing handles (tech.md §12 v5) ---------------------------------------------------------------

export type Rect = { x: number; y: number; w: number; h: number };
export type Corner = 'nw' | 'ne' | 'se' | 'sw';
export type SizeLimits = { min: number; max: number };

export const CORNERS: readonly Corner[] = ['nw', 'ne', 'se', 'sw'];
const CORNER_SIGN: Record<Corner, readonly [number, number]> = { nw: [-1, -1], ne: [1, -1], se: [1, 1], sw: [-1, 1] };

/** Visible handle and its touch area, in screen px: the area never drops under --target. */
export const HANDLE_PX = 11;
export const HANDLE_HIT_PX = 44;
/** Stem from the top edge to the rotation handle, and the gap to the angle bubble, in screen px. */
export const ROTATE_STEM_PX = 24;
const BUBBLE_GAP_PX = 22;

/** The corner of the unrotated box, in field units. */
export function cornerPoint(o: Rect, corner: Corner): Point {
  const [sx, sy] = CORNER_SIGN[corner];
  return { x: o.x + (o.w * (1 + sx)) / 2, y: o.y + (o.h * (1 + sy)) / 2 };
}

/** o grown about its own center to at least minPx on a side on screen (tech.md §12 v12, P7: --target). */
export function hitRect(o: Rect, unitPx: number, minPx: number = HANDLE_HIT_PX): Rect {
  const minUnits = minPx / unitPx;
  const w = Math.max(o.w, minUnits);
  const h = Math.max(o.h, minUnits);
  return { x: o.x + o.w / 2 - w / 2, y: o.y + o.h / 2 - h / 2, w, h };
}

/** Same rotation convention as resizeFromCorner: p turned into r's own, unrotated axes. */
function pointInRotatedRect(p: Point, r: Rect, rotationDeg: number): boolean {
  const dx = p.x - (r.x + r.w / 2);
  const dy = p.y - (r.y + r.h / 2);
  const a = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const lx = dx * cos + dy * sin;
  const ly = -dx * sin + dy * cos;
  return Math.abs(lx) <= r.w / 2 && Math.abs(ly) <= r.h / 2;
}

export type HitCandidate = { id: string; rect: Rect; rotation: number };

/**
 * Which object a tap at `point` (field units) lands on, tech.md §12 v12 (P7). Every candidate's own
 * rect first grows to hitRect; where two grown boxes overlap, the one whose own (ungrown) center sits
 * nearest the tap wins. Null when the tap lands on no one's grown box.
 */
export function pickObjectAtPoint(candidates: readonly HitCandidate[], point: Point, unitPx: number): string | null {
  let bestId: string | null = null;
  let bestDistSq = Infinity;
  for (const c of candidates) {
    if (!pointInRotatedRect(point, hitRect(c.rect, unitPx), c.rotation)) {
      continue;
    }
    const cx = c.rect.x + c.rect.w / 2;
    const cy = c.rect.y + c.rect.h / 2;
    const distSq = (point.x - cx) ** 2 + (point.y - cy) ** 2;
    if (distSq < bestDistSq) {
      bestId = c.id;
      bestDistSq = distSq;
    }
  }
  return bestId;
}

/**
 * Resizes a box, possibly turned by `rotation` degrees around its center, from a corner dragged by
 * (dx, dy) field units. The opposite corner stays where it is on screen; sizes are whole units within
 * the limits. At the edge of the field the growth stops, so the box neither leaves the field nor
 * slides away from the corner the admin is holding.
 */
export function resizeFromCorner(o: Rect, rotation: number, corner: Corner, dx: number, dy: number, limits: SizeLimits, fieldW: number, fieldH: number): Rect {
  const [sx, sy] = CORNER_SIGN[corner];
  const a = (rotation * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  // The pointer movement in the box's own axes.
  const lx = dx * cos + dy * sin;
  const ly = -dx * sin + dy * cos;
  let w = clamp(Math.round(o.w + sx * lx), limits.min, Math.min(limits.max, fieldW));
  let h = clamp(Math.round(o.h + sy * ly), limits.min, Math.min(limits.max, fieldH));
  const place = (pw: number, ph: number): Rect => {
    // The center moves by half the growth toward the dragged corner, turned back into field axes.
    const gx = (sx * (pw - o.w)) / 2;
    const gy = (sy * (ph - o.h)) / 2;
    const cx = o.x + o.w / 2 + gx * cos - gy * sin;
    const cy = o.y + o.h / 2 + gx * sin + gy * cos;
    return { x: Math.round(cx - pw / 2) + 0, y: Math.round(cy - ph / 2) + 0, w: pw, h: ph };
  };
  for (let step = 0; step < 2 * limits.max; step += 1) {
    const r = place(w, h);
    const outX = r.x < 0 || r.x + w > fieldW;
    const outY = r.y < 0 || r.y + h > fieldH;
    if (!outX && !outY) {
      return r;
    }
    const nextW = outX ? w + Math.sign(o.w - w) : w;
    const nextH = outY ? h + Math.sign(o.h - h) : h;
    if (nextW === w && nextH === h) {
      break;
    }
    w = nextW;
    h = nextH;
  }
  // A turned box can leave the field along the other axis; then it is pushed back in.
  const r = place(w, h);
  return { ...r, x: clamp(r.x, 0, fieldW - w), y: clamp(r.y, 0, fieldH - h) };
}

/**
 * The angle that points the rotation handle, drawn above the top edge, at the pointer: 0 straight up,
 * clockwise like SVG rotate(). Unsnapped; the editor snaps it to 15°.
 */
export function angleTowards(center: Point, pointer: Point): number {
  const deg = (Math.atan2(pointer.x - center.x, center.y - pointer.y) * 180) / Math.PI;
  return (deg + 360) % 360;
}

/** Where the angle bubble sits: past the rotation handle, turned with the object. */
export function angleBubbleCenter(o: Rect, rotation: number, unitPx: number): Point {
  const a = (rotation * Math.PI) / 180;
  const d = o.h / 2 + (ROTATE_STEM_PX + BUBBLE_GAP_PX) / unitPx;
  return { x: o.x + o.w / 2 + Math.sin(a) * d, y: o.y + o.h / 2 - Math.cos(a) * d };
}

export type Guide = { x1: number; y1: number; x2: number; y2: number };

/**
 * Alignment guides while an object is dragged: a line wherever an edge or the center of the moving box
 * matches an edge or the center of another one, spanning both boxes.
 */
export function alignmentGuides(moving: Rect, others: readonly Rect[]): Guide[] {
  const xs = (r: Rect) => [r.x, r.x + r.w / 2, r.x + r.w];
  const ys = (r: Rect) => [r.y, r.y + r.h / 2, r.y + r.h];
  const vertical = new Map<number, [number, number]>();
  const horizontal = new Map<number, [number, number]>();
  const extend = (m: Map<number, [number, number]>, at: number, lo: number, hi: number) => {
    const span = m.get(at);
    m.set(at, span === undefined ? [lo, hi] : [Math.min(span[0], lo), Math.max(span[1], hi)]);
  };
  for (const other of others) {
    for (const x of xs(moving)) {
      if (xs(other).includes(x)) {
        extend(vertical, x, Math.min(moving.y, other.y), Math.max(moving.y + moving.h, other.y + other.h));
      }
    }
    for (const y of ys(moving)) {
      if (ys(other).includes(y)) {
        extend(horizontal, y, Math.min(moving.x, other.x), Math.max(moving.x + moving.w, other.x + other.w));
      }
    }
  }
  return [
    ...[...vertical].map(([x, [y1, y2]]) => ({ x1: x, y1, x2: x, y2 })),
    ...[...horizontal].map(([y, [x1, x2]]) => ({ x1, y1: y, x2, y2: y })),
  ];
}
