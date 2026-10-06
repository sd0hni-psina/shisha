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
