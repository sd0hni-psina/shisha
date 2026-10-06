import { useGesture } from '@use-gesture/react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

import type { HallObject, TableStatus } from '../api/types';
import { ru } from '../i18n/ru';
import { MapContext } from './mapContext';
import {
  clampObjectToField,
  clampViewport,
  fitViewport,
  panByPx,
  resizeViewport,
  screenToField,
  snapToGrid,
  zoomAround,
  zoomLimits,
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
  selectedId?: string;
  warnIds?: string[];
  /** Visible part of the field in units, for MiniMap and the zoom chip (tech.md §12 v3 note). */
  onViewportChange?: (viewport: MapViewport) => void;
};

type Drag = { id: string; x: number; y: number };

// Movement under this many px counts as a tap, not a pan.
const TAP_SLOP_PX = 6;
const WHEEL_ZOOM_PER_PX = 0.002;

export function HallMap({
  objects,
  statuses,
  fieldW,
  fieldH,
  fit = false,
  onObjectTap,
  editable = false,
  onObjectMove,
  selectedId,
  warnIds,
  onViewportChange,
}: HallMapProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState<Size | null>(null);
  // null while the master has not zoomed or panned: the map then shows the fitted field.
  const [userViewport, setUserViewport] = useState<Viewport | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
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
  const viewport = fit || userViewport === null ? fitted : userViewport;
  const setViewport = (update: (vp: Viewport) => Viewport) => setUserViewport((vp) => update(vp ?? fitted));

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

  useGesture(
    {
      onDrag: ({ event, delta: [dx, dy], movement: [mx, my], first, last, memo }) => {
        if (Math.hypot(mx, my) > TAP_SLOP_PX) {
          movedRef.current = true;
        }
        const target = first ? (event.target as Element | null)?.closest('[data-object-id]') : null;
        const grabbed: HallObject | undefined | null = first
          ? editable
            ? objects.find((o) => o.id === target?.getAttribute('data-object-id'))
            : null
          : (memo as HallObject | null | undefined);

        if (grabbed) {
          const x = grabbed.x + mx / unitPx;
          const y = grabbed.y + my / unitPx;
          const snapped = clampObjectToField({ x: snapToGrid(x), y: snapToGrid(y), w: grabbed.w, h: grabbed.h }, fieldW, fieldH);
          if (last) {
            setDrag(null);
            if (movedRef.current) {
              onObjectMove?.(grabbed.id, snapped.x, snapped.y);
            }
          } else {
            setDrag({ id: grabbed.id, ...snapped });
          }
          return grabbed;
        }
        if (!fit) {
          setViewport((vp) => clampViewport(panByPx(vp, dx, dy, unitPx), fieldW, fieldH));
        }
        return null;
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

  const shown = objects.map((o) => (drag?.id === o.id ? { ...o, x: drag.x, y: drag.y } : o));
  // Partitions first, then objects, the selected one last so its outline stays on top.
  const ordered = [
    ...shown.filter((o) => o.kind === 'partition'),
    ...shown.filter((o) => o.kind !== 'partition' && o.id !== selectedId),
    ...shown.filter((o) => o.kind !== 'partition' && o.id === selectedId),
  ];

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
              <ObjectShape object={o} status={status} selected={o.id === selectedId} />
            </g>
          );
        })}
      </svg>
    </MapContext.Provider>
  );
}
