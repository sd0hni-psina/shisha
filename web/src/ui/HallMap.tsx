import { useGesture } from '@use-gesture/react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';

import type { HallObject, TableStatus } from '../api/types';
import { SIZE_MAX, SIZE_MIN, snapRotation } from '../domain/layout';
import { ru } from '../i18n/ru';
import { MapContext } from './mapContext';
import {
  CORNERS,
  HANDLE_HIT_PX,
  HANDLE_PX,
  ROTATE_STEM_PX,
  alignmentGuides,
  angleBubbleCenter,
  angleTowards,
  clampObjectToField,
  clampViewport,
  cornerPoint,
  fitViewport,
  fitViewportForTouch,
  hitRect,
  panByPx,
  pickObjectAtPoint,
  resizeFromCorner,
  resizeViewport,
  screenToField,
  snapToGrid,
  zoomAround,
  zoomLimits,
  type Corner,
  type Guide,
  type Rect,
  type Size,
  type Viewport,
} from './mapGeometry';
import { ObjectShape } from './ObjectShape';
import { statusWord } from './tokens';
import styles from './HallMap.module.css';

export type MapViewport = Viewport;

export type HallMapProps = {
  objects: HallObject[];
  statuses: Record<string, TableStatus>;
  fieldW: number;
  fieldH: number;
  /** Lock to the whole field (landscape layout); taps still work. */
  fit?: boolean;
  /** Fires for every object, partitions included: the service decides what a tap may do (CLAUDE.md §6). */
  onObjectTap: (id: string) => void;
  editable?: boolean;
  /** Fires once on release with coordinates snapped to the 1 unit grid and kept inside the field. */
  onObjectMove?: (id: string, x: number, y: number) => void;
  /** v5: fires once on release of a corner handle of the selected object. */
  onObjectResize?: (id: string, rect: Rect) => void;
  /** v5: fires once on release of the rotation handle, snapped to 15°. */
  onObjectRotate?: (id: string, rotation: number) => void;
  /** v5: a tap on the field outside every object, so the editor can drop the selection. */
  onBackgroundTap?: () => void;
  selectedId?: string;
  warnIds?: string[];
  /** Visible part of the field in units, for MiniMap and the zoom chip (tech.md §12 v3 note). */
  onViewportChange?: (viewport: MapViewport) => void;
  /** v6: caption under the label by object id, such as minutes since the start (ObjectShape.badge). */
  badges?: Record<string, string>;
};

type Preview = { id: string; x: number; y: number; w: number; h: number; rotation: number };

type Grab =
  | { type: 'move'; object: HallObject }
  | { type: 'resize'; object: HallObject; corner: Corner }
  | { type: 'rotate'; object: HallObject }
  | { type: 'pan' };

// Movement under this many px counts as a tap, not a pan.
const TAP_SLOP_PX = 6;
const WHEEL_ZOOM_PER_PX = 0.002;
const SIZE_LIMITS = { min: SIZE_MIN, max: SIZE_MAX };

const isCorner = (v: string | null | undefined): v is Corner => CORNERS.some((c) => c === v);

export function HallMap({
  objects,
  statuses,
  fieldW,
  fieldH,
  fit = false,
  onObjectTap,
  editable = false,
  onObjectMove,
  onObjectResize,
  onObjectRotate,
  onBackgroundTap,
  selectedId,
  warnIds,
  onViewportChange,
  badges,
}: HallMapProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState<Size | null>(null);
  // null while the master has not zoomed or panned: the map then shows the fitted field.
  const [userViewport, setUserViewport] = useState<Viewport | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  // Set when a pointer moved past the tap slop, so the click that follows a pan is not a tap.
  const movedRef = useRef(false);
  const fieldRef = useRef({ w: fieldW, h: fieldH });
  useEffect(() => {
    fieldRef.current = { w: fieldW, h: fieldH };
  }, [fieldW, fieldH]);

  // ResizeObserver reports the first size right after observe() and then every rotation; a new size
  // keeps the zoom and the center of what the master was looking at.
  useLayoutEffect(() => {
    const el = svgRef.current;
    if (el === null || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) {
        return;
      }
      const next = { w: r.width, h: r.height };
      const field = fieldRef.current;
      setSize((prev) => (prev?.w === next.w && prev.h === next.h ? prev : next));
      setUserViewport((vp) => (vp === null ? null : clampViewport(resizeViewport(vp, next, field.w, field.h), field.w, field.h)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitted = fitViewport(fieldW, fieldH, size);
  const touchFitted = fitViewportForTouch(fieldW, fieldH, objects, size);
  const viewport = fit ? fitted : userViewport ?? touchFitted;
  const setViewport = (update: (vp: Viewport) => Viewport) => setUserViewport((vp) => update(vp ?? touchFitted));

  useEffect(() => {
    onViewportChange?.(viewport);
    // Compare by value: a fresh fitted object each render must not loop the parent.
  }, [viewport.x, viewport.y, viewport.w, viewport.h]); // eslint-disable-line react-hooks/exhaustive-deps

  const limits = zoomLimits(fitted);
  const unitPx = size === null ? 1 : size.w / viewport.w;
  const warnSet = useMemo(() => new Set(warnIds ?? []), [warnIds]);

  const localPoint = (clientX: number, clientY: number) => {
    const r = svgRef.current?.getBoundingClientRect();
    return { x: clientX - (r?.left ?? 0), y: clientY - (r?.top ?? 0) };
  };

  const grab = (target: Element | null): Grab => {
    if (!editable || target === null) {
      return { type: 'pan' };
    }
    const handle = target.closest('[data-handle]')?.getAttribute('data-handle');
    const selected = objects.find((o) => o.id === selectedId);
    if (selected !== undefined && handle === 'rotate') {
      return { type: 'rotate', object: selected };
    }
    if (selected !== undefined && isCorner(handle)) {
      return { type: 'resize', object: selected, corner: handle };
    }
    const id = target.closest('[data-object-id]')?.getAttribute('data-object-id');
    const object = objects.find((o) => o.id === id);
    return object === undefined ? { type: 'pan' } : { type: 'move', object };
  };

  useGesture(
    {
      onDrag: ({ event, xy: [px, py], delta: [dx, dy], movement: [mx, my], first, last, memo }) => {
        if (Math.hypot(mx, my) > TAP_SLOP_PX) {
          movedRef.current = true;
        }
        const g: Grab = first ? grab(event.target as Element | null) : ((memo as Grab | undefined) ?? { type: 'pan' });
        const finish = (apply: () => void) => {
          if (last) {
            setPreview(null);
            setGuides([]);
            if (movedRef.current) {
              apply();
            }
          }
        };

        switch (g.type) {
          case 'move': {
            const o = g.object;
            const at = clampObjectToField({ x: snapToGrid(o.x + mx / unitPx), y: snapToGrid(o.y + my / unitPx), w: o.w, h: o.h }, fieldW, fieldH);
            if (!last) {
              setPreview({ id: o.id, ...at, w: o.w, h: o.h, rotation: o.rotation });
              setGuides(alignmentGuides({ ...at, w: o.w, h: o.h }, objects.filter((x) => x.id !== o.id)));
            }
            finish(() => onObjectMove?.(o.id, at.x, at.y));
            break;
          }
          case 'resize': {
            const o = g.object;
            const r = resizeFromCorner(o, o.rotation, g.corner, mx / unitPx, my / unitPx, SIZE_LIMITS, fieldW, fieldH);
            if (!last) {
              setPreview({ id: o.id, ...r, rotation: o.rotation });
            }
            finish(() => onObjectResize?.(o.id, r));
            break;
          }
          case 'rotate': {
            const o = g.object;
            const center = { x: o.x + o.w / 2, y: o.y + o.h / 2 };
            const rotation = snapRotation(angleTowards(center, screenToField(viewport, unitPx, localPoint(px, py))));
            if (!last) {
              setPreview({ id: o.id, x: o.x, y: o.y, w: o.w, h: o.h, rotation });
            }
            finish(() => onObjectRotate?.(o.id, rotation));
            break;
          }
          case 'pan':
            if (!fit) {
              setViewport((vp) => clampViewport(panByPx(vp, dx, dy, unitPx), fieldW, fieldH));
            }
            break;
        }
        return g;
      },
      onPinch: ({ origin: [ox, oy], offset: [scale], memo, first }) => {
        if (fit) {
          return undefined;
        }
        movedRef.current = true;
        const start = (first ? { vp: viewport, scale } : memo) as { vp: Viewport; scale: number };
        const startUnitPx = size === null ? 1 : size.w / start.vp.w;
        const anchor = screenToField(start.vp, startUnitPx, localPoint(ox, oy));
        setViewport(() => clampViewport(zoomAround(start.vp, scale / start.scale, anchor, limits), fieldW, fieldH));
        return start;
      },
      onWheel: ({ event, delta: [, dy] }) => {
        if (fit) {
          return;
        }
        event.preventDefault();
        const anchor = screenToField(viewport, unitPx, localPoint(event.clientX, event.clientY));
        setViewport((vp) => clampViewport(zoomAround(vp, Math.exp(-dy * WHEEL_ZOOM_PER_PX), anchor, limits), fieldW, fieldH));
      },
    },
    {
      target: svgRef,
      eventOptions: { passive: false },
      drag: { pointer: { capture: false } },
      pinch: { scaleBounds: { min: 0.1, max: 40 } },
    },
  );

  const tap = (id: string) => {
    if (!movedRef.current) {
      onObjectTap(id);
    }
  };
  const onKey = (id: string) => (e: KeyboardEvent<SVGGElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onObjectTap(id);
    }
  };
  const onSvgClick = (e: MouseEvent<SVGSVGElement>) => {
    const target = e.target as Element;
    if (!movedRef.current && target.closest('[data-object-id], [data-handle]') === null) {
      onBackgroundTap?.();
    }
  };
  // tech.md §12 v12 (P7): a tap in an object's grown padding, past its own shape, resolves to whoever
  // of every object's padding is nearest-centered on the exact point — a plain click target can only
  // ever report the one rect the browser decided was on top.
  const onHitTargetClick = (fallbackId: string) => (e: MouseEvent<SVGRectElement>) => {
    if (movedRef.current) {
      return;
    }
    const point = screenToField(viewport, unitPx, localPoint(e.clientX, e.clientY));
    const candidates = objects.map((o) => ({ id: o.id, rect: o, rotation: o.rotation }));
    tap(pickObjectAtPoint(candidates, point, unitPx) ?? fallbackId);
  };

  const shown = objects.map((o) => (preview?.id === o.id ? { ...o, ...preview } : o));
  // Partitions first, then objects, the selected one last so its outline stays on top.
  const ordered = [
    ...shown.filter((o) => o.kind === 'partition'),
    ...shown.filter((o) => o.kind !== 'partition' && o.id !== selectedId),
    ...shown.filter((o) => o.kind !== 'partition' && o.id === selectedId),
  ];
  const selected = editable ? shown.find((o) => o.id === selectedId) : undefined;

  return (
    <MapContext.Provider value={{ unitPx, warnIds: warnSet }}>
      <svg
        ref={svgRef}
        className={styles.map}
        viewBox={`${viewport.x} ${viewport.y} ${viewport.w} ${viewport.h}`}
        preserveAspectRatio="xMidYMid meet"
        role="group"
        aria-label={ru.map.label}
        onPointerDown={() => {
          movedRef.current = false;
        }}
        onClick={onSvgClick}
      >
        {editable && (
          <defs>
            <pattern id="hallmap-dots" width="5" height="5" x="-2.5" y="-2.5" patternUnits="userSpaceOnUse">
              <circle className={styles.dot} cx="2.5" cy="2.5" r={1.1 / unitPx} />
            </pattern>
          </defs>
        )}
        <rect className={styles.field} x={0} y={0} width={fieldW} height={fieldH} rx={1.2} strokeWidth={1.4 / unitPx} />
        {editable && <rect x={0} y={0} width={fieldW} height={fieldH} fill="url(#hallmap-dots)" />}
        {/* Touch areas of the handles lie under the objects: where they overlap, a drag moves the object. */}
        {selected !== undefined && <HandleTargets object={selected} unitPx={unitPx} />}
        {/* Grown padding under every object (tech.md §12 v12, P7): under the shapes, same rule as above. */}
        <ObjectHitTargets objects={shown} unitPx={unitPx} onClick={onHitTargetClick} />
        {ordered.map((o) => {
          const status = statuses[o.id] ?? 'free';
          return (
            <g
              key={o.id}
              data-object-id={o.id}
              className={styles.object}
              role="button"
              tabIndex={0}
              aria-label={o.kind === 'partition' ? ru.map.partition : `${o.label}, ${statusWord(status)}`}
              onClick={() => tap(o.id)}
              onKeyDown={onKey(o.id)}
            >
              <ObjectShape object={o} status={status} badge={badges?.[o.id]} selected={o.id === selectedId} />
            </g>
          );
        })}
        {guides.map((g) => (
          <line key={`${g.x1}:${g.y1}:${g.x2}:${g.y2}`} className={styles.guide} {...g} strokeWidth={1.4 / unitPx} strokeDasharray={`${5 / unitPx} ${4 / unitPx}`} />
        ))}
        {selected !== undefined && <Selection object={selected} unitPx={unitPx} />}
      </svg>
    </MapContext.Provider>
  );
}

const rotateAround = (o: HallObject) => `rotate(${o.rotation} ${o.x + o.w / 2} ${o.y + o.h / 2})`;

/** Invisible per-object padding, grown to --target, under the shapes (tech.md §12 v12, P7). */
function ObjectHitTargets({ objects, unitPx, onClick }: { objects: readonly HallObject[]; unitPx: number; onClick: (id: string) => (e: MouseEvent<SVGRectElement>) => void }) {
  return (
    <>
      {objects.map((o) => {
        const r = hitRect(o, unitPx);
        return (
          <rect
            key={o.id}
            data-object-id={o.id}
            aria-hidden="true"
            className={styles.hit}
            transform={rotateAround(o)}
            x={r.x}
            y={r.y}
            width={r.w}
            height={r.h}
            onClick={onClick(o.id)}
          />
        );
      })}
    </>
  );
}

/** Invisible 44px targets of the four corners and the rotation handle (tech.md §12: --target). */
function HandleTargets({ object: o, unitPx }: { object: HallObject; unitPx: number }) {
  const hit = HANDLE_HIT_PX / unitPx;
  return (
    <g transform={rotateAround(o)}>
      {CORNERS.map((c) => {
        const p = cornerPoint(o, c);
        return <rect key={c} data-handle={c} className={styles.hit} x={p.x - hit / 2} y={p.y - hit / 2} width={hit} height={hit} />;
      })}
      <circle data-handle="rotate" className={styles.hit} cx={o.x + o.w / 2} cy={o.y - ROTATE_STEM_PX / unitPx} r={hit / 2} />
    </g>
  );
}

/** The frame, the visible handles and the angle bubble of the selected object, as in the mockup. */
function Selection({ object: o, unitPx }: { object: HallObject; unitPx: number }) {
  const hs = HANDLE_PX / unitPx;
  const sw = 1.6 / unitPx;
  const pad = 1.2 / unitPx;
  const stem = ROTATE_STEM_PX / unitPx;
  const cx = o.x + o.w / 2;
  const bubble = angleBubbleCenter(o, o.rotation, unitPx);
  const bw = 44 / unitPx;
  const bh = 22 / unitPx;
  return (
    <g className={styles.selection} aria-hidden="true">
      <g transform={rotateAround(o)}>
        <rect className={styles.frame} x={o.x - pad} y={o.y - pad} width={o.w + 2 * pad} height={o.h + 2 * pad} strokeWidth={sw} strokeDasharray={`${5 / unitPx} ${3 / unitPx}`} />
        <line className={styles.frame} x1={cx} y1={o.y} x2={cx} y2={o.y - stem} strokeWidth={sw} />
        {CORNERS.map((c) => {
          const p = cornerPoint(o, c);
          return <rect key={c} className={styles.handle} x={p.x - hs / 2} y={p.y - hs / 2} width={hs} height={hs} rx={2.5 / unitPx} strokeWidth={sw} />;
        })}
        <circle className={styles.rotateHandle} cx={cx} cy={o.y - stem} r={hs * 0.72} strokeWidth={sw} />
      </g>
      <rect className={styles.bubble} x={bubble.x - bw / 2} y={bubble.y - bh / 2} width={bw} height={bh} rx={bh / 2} />
      <text className={styles.bubbleText} x={bubble.x} y={bubble.y + 4.2 / unitPx} fontSize={13 / unitPx}>
        {ru.map.degrees(o.rotation)}
      </text>
    </g>
  );
}
