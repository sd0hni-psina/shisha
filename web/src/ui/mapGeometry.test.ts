import { describe, expect, it } from 'vitest';

import {
  LABEL_MIN_PX,
  MAX_ZOOM,
  clampObjectToField,
  clampViewport,
  fitViewport,
  labelFontSize,
  objectLayout,
  panByPx,
  pipPoints,
  resizeViewport,
  screenToField,
  snapToGrid,
  zoomAround,
  zoomFactor,
  zoomLimits,
  type Viewport,
} from './mapGeometry';

// Expectations come from tech.md §7 (field in units, origin top-left, snap 1 unit), §12 (label
// never under 12px) and the map geometry of the "Дым" mockup.

const FIELD_W = 160;
const FIELD_H = 100;

function expectViewport(actual: Viewport, expected: Viewport): void {
  expect(actual.x).toBeCloseTo(expected.x, 9);
  expect(actual.y).toBeCloseTo(expected.y, 9);
  expect(actual.w).toBeCloseTo(expected.w, 9);
  expect(actual.h).toBeCloseTo(expected.h, 9);
}

describe('fitViewport', () => {
  it('shows the whole field centered vertically in a portrait container', () => {
    // 320px wide: 2px per unit limits the width, the height has spare room.
    expectViewport(fitViewport(FIELD_W, FIELD_H, { w: 320, h: 400 }), { x: 0, y: -50, w: 160, h: 200 });
  });

  it('shows the whole field centered horizontally in a landscape container', () => {
    // 250px high: 2.5px per unit limits the height.
    expectViewport(fitViewport(FIELD_W, FIELD_H, { w: 800, h: 250 }), { x: -80, y: 0, w: 320, h: 100 });
  });

  it('keeps the aspect ratio of the container so the field is never stretched', () => {
    const vp = fitViewport(FIELD_W, FIELD_H, { w: 366, h: 512 });
    expect(vp.w / vp.h).toBeCloseTo(366 / 512, 9);
    expect(vp.w).toBeGreaterThanOrEqual(FIELD_W - 1e-9);
    expect(vp.h).toBeGreaterThanOrEqual(FIELD_H - 1e-9);
  });

  it('falls back to the bare field when the container has no size yet', () => {
    expectViewport(fitViewport(FIELD_W, FIELD_H, null), { x: 0, y: 0, w: 160, h: 100 });
    expectViewport(fitViewport(FIELD_W, FIELD_H, { w: 0, h: 300 }), { x: 0, y: 0, w: 160, h: 100 });
  });
});

describe('clampViewport', () => {
  it('keeps a zoomed viewport inside the field', () => {
    expectViewport(clampViewport({ x: -10, y: -5, w: 40, h: 30 }, FIELD_W, FIELD_H), { x: 0, y: 0, w: 40, h: 30 });
    expectViewport(clampViewport({ x: 150, y: 90, w: 40, h: 30 }, FIELD_W, FIELD_H), { x: 120, y: 70, w: 40, h: 30 });
  });

  it('leaves a viewport that already fits untouched', () => {
    expectViewport(clampViewport({ x: 20, y: 10, w: 40, h: 30 }, FIELD_W, FIELD_H), { x: 20, y: 10, w: 40, h: 30 });
  });

  it('centers the field on an axis where the viewport is wider than the field', () => {
    expectViewport(clampViewport({ x: 7, y: 20, w: 160, h: 200 }, FIELD_W, FIELD_H), { x: 0, y: -50, w: 160, h: 200 });
  });
});

describe('zoomLimits and zoomAround', () => {
  const fit = fitViewport(FIELD_W, FIELD_H, { w: 320, h: 400 });
  const limits = zoomLimits(fit);

  it('allows zoom between the fitted field and four times closer', () => {
    expect(MAX_ZOOM).toBe(4);
    expect(limits.maxW).toBeCloseTo(fit.w, 9);
    expect(limits.minW).toBeCloseTo(fit.w / 4, 9);
  });

  it('keeps the anchor point at the same place on screen', () => {
    const vp: Viewport = { x: 10, y: 10, w: 80, h: 100 };
    const anchor = { x: 30, y: 60 };
    const next = zoomAround(vp, 2, anchor, limits);
    expect(next.w).toBeCloseTo(40, 9);
    expect(next.h).toBeCloseTo(50, 9);
    expect((anchor.x - next.x) / next.w).toBeCloseTo((anchor.x - vp.x) / vp.w, 9);
    expect((anchor.y - next.y) / next.h).toBeCloseTo((anchor.y - vp.y) / vp.h, 9);
  });

  it('never zooms closer than four times the fit', () => {
    const next = zoomAround(fit, 100, { x: 80, y: 50 }, limits);
    expect(next.w).toBeCloseTo(fit.w / 4, 9);
    expect(next.w / next.h).toBeCloseTo(fit.w / fit.h, 9);
  });

  it('never zooms out past the fitted field', () => {
    const vp: Viewport = { x: 40, y: 20, w: 80, h: 100 };
    const next = zoomAround(vp, 0.01, { x: 80, y: 70 }, limits);
    expect(next.w).toBeCloseTo(fit.w, 9);
    expect(next.h).toBeCloseTo(fit.h, 9);
  });

  it('treats a non-finite or non-positive factor as no zoom', () => {
    const vp: Viewport = { x: 40, y: 20, w: 80, h: 100 };
    expectViewport(zoomAround(vp, Number.NaN, { x: 0, y: 0 }, limits), vp);
    expectViewport(zoomAround(vp, 0, { x: 0, y: 0 }, limits), vp);
  });
});

describe('zoomFactor', () => {
  it('reads 1 at the fitted field and grows as the viewport shrinks', () => {
    const fit = fitViewport(FIELD_W, FIELD_H, { w: 320, h: 400 });
    expect(zoomFactor(fit, FIELD_W, FIELD_H)).toBeCloseTo(1, 9);
    const closer = zoomAround(fit, 1.8, { x: 80, y: 50 }, zoomLimits(fit));
    expect(zoomFactor(closer, FIELD_W, FIELD_H)).toBeCloseTo(1.8, 9);
  });
});

describe('panByPx and screenToField', () => {
  it('moves the field with the finger: dragging right reveals the left part', () => {
    const vp: Viewport = { x: 40, y: 20, w: 80, h: 50 };
    expectViewport(panByPx(vp, 30, -12, 3), { x: 30, y: 24, w: 80, h: 50 });
  });

  it('maps a container pixel to field units', () => {
    const vp: Viewport = { x: 40, y: 20, w: 80, h: 50 };
    expect(screenToField(vp, 4, { x: 100, y: 60 })).toEqual({ x: 65, y: 35 });
  });
});

describe('resizeViewport', () => {
  it('keeps the zoom factor and the center when the phone rotates', () => {
    const portrait = { w: 320, h: 400 };
    const landscape = { w: 800, h: 250 };
    const fit = fitViewport(FIELD_W, FIELD_H, portrait);
    const zoomed = clampViewport(zoomAround(fit, 2, { x: 50, y: 40 }, zoomLimits(fit)), FIELD_W, FIELD_H);
    const next = resizeViewport(zoomed, landscape, FIELD_W, FIELD_H);
    expect(zoomFactor(next, FIELD_W, FIELD_H)).toBeCloseTo(2, 9);
    expect(next.w / next.h).toBeCloseTo(800 / 250, 9);
    expect(next.x + next.w / 2).toBeCloseTo(zoomed.x + zoomed.w / 2, 9);
    expect(next.y + next.h / 2).toBeCloseTo(zoomed.y + zoomed.h / 2, 9);
  });

  it('stays at the fitted field when it was fitted before', () => {
    const fit = fitViewport(FIELD_W, FIELD_H, { w: 320, h: 400 });
    expectViewport(resizeViewport(fit, { w: 800, h: 250 }, FIELD_W, FIELD_H), fitViewport(FIELD_W, FIELD_H, { w: 800, h: 250 }));
  });
});

describe('snapToGrid', () => {
  it('snaps to the 1 unit step of tech.md §7', () => {
    expect(snapToGrid(3.4)).toBe(3);
    expect(snapToGrid(3.5)).toBe(4);
    expect(snapToGrid(12)).toBe(12);
    expect(snapToGrid(-0.4)).toBe(0);
    expect(Object.is(snapToGrid(-0.4), -0)).toBe(false);
  });

  it('supports a coarser step', () => {
    expect(snapToGrid(7.4, 5)).toBe(5);
    expect(snapToGrid(7.6, 5)).toBe(10);
  });
});

describe('clampObjectToField', () => {
  it('keeps the whole object inside the field', () => {
    expect(clampObjectToField({ x: -3, y: -1, w: 8, h: 6 }, FIELD_W, FIELD_H)).toEqual({ x: 0, y: 0 });
    expect(clampObjectToField({ x: 155, y: 97, w: 8, h: 6 }, FIELD_W, FIELD_H)).toEqual({ x: 152, y: 94 });
    expect(clampObjectToField({ x: 20, y: 30, w: 8, h: 6 }, FIELD_W, FIELD_H)).toEqual({ x: 20, y: 30 });
  });

  it('pins an object larger than the field to the origin', () => {
    expect(clampObjectToField({ x: 10, y: 10, w: 60, h: 60 }, 50, 50)).toEqual({ x: 0, y: 0 });
  });
});

describe('labelFontSize', () => {
  it('mirrors the --label-min token', () => {
    expect(LABEL_MIN_PX).toBe(12);
  });

  it('renders the label at no less than 12 screen px at any zoom', () => {
    for (const unitPx of [0.5, 1, 2.2875, 2.4, 3.7, 5, 9.6, 20]) {
      expect(labelFontSize(unitPx) * unitPx).toBeGreaterThanOrEqual(12 - 1e-9);
    }
    expect(labelFontSize(2)).toBe(6);
  });

  it('falls back to 12 units when the scale is unknown', () => {
    expect(labelFontSize(0)).toBe(12);
    expect(labelFontSize(Number.NaN)).toBe(12);
  });
});

describe('pipPoints', () => {
  const cx = 10;
  const cy = 20;
  const s = 2;

  it('draws green as a circle of radius .6s', () => {
    expect(pipPoints('circle', cx, cy, s)).toEqual({ kind: 'circle', cx, cy, r: 1.2 });
  });

  it('draws yellow as a four point diamond', () => {
    const pip = pipPoints('diamond', cx, cy, s);
    expect(pip).toEqual({
      kind: 'polygon',
      points: [
        { x: 10, y: 18.5 },
        { x: 11.5, y: 20 },
        { x: 10, y: 21.5 },
        { x: 8.5, y: 20 },
      ],
    });
  });

  it('draws red as a three point triangle', () => {
    const pip = pipPoints('triangle', cx, cy, s);
    expect(pip?.kind).toBe('polygon');
    if (pip?.kind !== 'polygon') return;
    expect(pip.points).toHaveLength(3);
    const [top, right, left] = pip.points;
    expect(top?.x).toBeCloseTo(10, 9);
    expect(top?.y).toBeCloseTo(18.56, 9);
    expect(right?.x).toBeCloseTo(11.6, 9);
    expect(right?.y).toBeCloseTo(21.2, 9);
    expect(left?.x).toBeCloseTo(8.4, 9);
    expect(left?.y).toBeCloseTo(21.2, 9);
  });

  it('draws nothing for a free object', () => {
    expect(pipPoints(null, cx, cy, s)).toBeNull();
  });
});

describe('objectLayout', () => {
  const table = { kind: 'table' as const, shape: 'rect' as const, x: 22, y: 24, w: 8, h: 6 };

  it('keeps the outline 1.6 screen px thick at any zoom', () => {
    expect(objectLayout(table, 2, false).strokeWidth * 2).toBeCloseTo(1.6, 9);
    expect(objectLayout(table, 8, false).strokeWidth * 8).toBeCloseTo(1.6, 9);
  });

  it('rounds a table rect by min(1.2, w/6) and a bar seat by .6', () => {
    expect(objectLayout(table, 2, false).rx).toBeCloseTo(1.2, 9);
    expect(objectLayout({ ...table, w: 3 }, 2, false).rx).toBeCloseTo(0.5, 9);
    expect(objectLayout({ ...table, kind: 'bar_seat' }, 2, false).rx).toBeCloseTo(0.6, 9);
  });

  it('shows the badge only when the object is at least 30 screen px on its short side', () => {
    // 6 units * 5px = 30px on the short side.
    expect(objectLayout(table, 5, true).badgeVisible).toBe(true);
    expect(objectLayout(table, 4.9, true).badgeVisible).toBe(false);
    expect(objectLayout(table, 20, false).badgeVisible).toBe(false);
  });

  it('sizes the label to 12 screen px and the badge text slightly smaller', () => {
    const layout = objectLayout(table, 3, true);
    expect(layout.labelSize * 3).toBeCloseTo(12, 9);
    expect(layout.badgeSize).toBeCloseTo(layout.labelSize * 0.92, 9);
    expect(layout.badgeY).toBeGreaterThan(layout.labelY);
  });

  it('centers a lone label on the object', () => {
    const layout = objectLayout(table, 3, false);
    expect(layout.cx).toBe(26);
    expect(layout.cy).toBe(27);
    // Baseline sits .36em under the center so the glyphs look vertically centered.
    expect(layout.labelY).toBeCloseTo(27 + layout.labelSize * 0.36, 9);
  });

  it('places the pip in the top-right corner of a rect', () => {
    const layout = objectLayout(table, 2, false);
    const s = Math.max(4.5 / 2, 1.2);
    expect(layout.pipSize).toBeCloseTo(s, 9);
    expect(layout.pipX).toBeCloseTo(22 + 8 - 1.05 * s, 9);
    expect(layout.pipY).toBeCloseTo(24 + 1.05 * s, 9);
  });

  it('places the pip on the upper right of a circle', () => {
    const layout = objectLayout({ ...table, shape: 'circle', w: 9, h: 9 }, 2, false);
    expect(layout.pipX).toBeCloseTo(22 + 4.5 + 0.3 * 9, 9);
    expect(layout.pipY).toBeCloseTo(24 + 4.5 - 0.3 * 9, 9);
  });

  it('keeps the pip at least 1.2 units when zoomed in', () => {
    expect(objectLayout(table, 10, false).pipSize).toBeCloseTo(1.2, 9);
  });

  it('draws a bar line and three stools for a bar seat big enough on screen', () => {
    const bar = { kind: 'bar_seat' as const, shape: 'rect' as const, x: 6, y: 6, w: 16, h: 8 };
    const layout = objectLayout(bar, 2, false);
    expect(layout.barLine).not.toBeNull();
    expect(layout.barLine?.y1).toBeCloseTo(6 + 8 - 2, 9);
    expect(layout.stools).toHaveLength(3);
    expect(layout.stools.map((s) => s.cx)).toEqual([6 + 16 / 6, 6 + 16 / 2, 6 + (16 * 5) / 6]);
    // 8 units * 1.5px = 12px on the short side: too small for stools.
    expect(objectLayout(bar, 1.5, false).stools).toHaveLength(0);
  });

  it('draws no bar details for a table', () => {
    const layout = objectLayout(table, 4, false);
    expect(layout.barLine).toBeNull();
    expect(layout.stools).toHaveLength(0);
  });
});
