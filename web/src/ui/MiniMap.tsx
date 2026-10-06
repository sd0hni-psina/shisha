import type { HallObject } from '../api/types';
import type { MapViewport } from './HallMap';
import styles from './MiniMap.module.css';

export type MiniMapProps = { objects: HallObject[]; fieldW: number; fieldH: number; viewport: MapViewport };

/** Overview of the whole field with a frame of the visible part. Decorative: the map itself is the content. */
export function MiniMap({ objects, fieldW, fieldH, viewport }: MiniMapProps) {
  return (
    <span className={styles.holder} aria-hidden="true">
      <svg className={styles.svg} viewBox={`0 0 ${fieldW} ${fieldH}`} style={{ aspectRatio: `${fieldW} / ${fieldH}` }}>
        <rect className={styles.field} width={fieldW} height={fieldH} />
        {objects.map((o) => (
          <rect
            key={o.id}
            className={o.kind === 'partition' ? styles.wall : styles.object}
            x={o.x}
            y={o.y}
            width={o.w}
            height={o.h}
            rx={o.kind === 'partition' ? 0 : 1}
          />
        ))}
        <rect className={styles.viewport} x={viewport.x} y={viewport.y} width={viewport.w} height={viewport.h} />
      </svg>
    </span>
  );
}
