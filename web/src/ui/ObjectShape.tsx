import { useContext } from 'react';

import type { HallObject, TableStatus } from '../api/types';
import { cx } from './cx';
import { MapContext } from './mapContext';
import { objectLayout, pipPoints } from './mapGeometry';
import { STATUS_SHAPE, statusWord } from './tokens';
import styles from './ObjectShape.module.css';

export type ObjectShapeProps = {
  object: HallObject;
  status: TableStatus;
  /** Short text under the label: elapsed minutes, overdue time or the master's name. */
  badge?: string;
  selected?: boolean;
};

/**
 * One object on the hall map, drawn in field units inside HallMap's SVG. "Дым" draws only an outline
 * in the status color (no fill), and the pip shape repeats the status for anyone who cannot tell the
 * colors apart. A partition is a plain wall: no label, no status, no pip.
 */
export function ObjectShape({ object: o, status, badge, selected = false }: ObjectShapeProps) {
  const { unitPx, warnIds } = useContext(MapContext);
  const cxv = o.x + o.w / 2;
  const cyv = o.y + o.h / 2;
  const rotate = o.rotation !== 0 ? `rotate(${o.rotation} ${cxv} ${cyv})` : undefined;

  if (o.kind === 'partition') {
    return <rect className={styles.wall} x={o.x} y={o.y} width={o.w} height={o.h} rx={0.3} transform={rotate} />;
  }

  const layout = objectLayout(o, unitPx, badge !== undefined);
  const outline = cx(styles.outline, styles[status], warnIds.has(o.id) && styles.warn, selected && styles.selected);
  const pip = pipPoints(STATUS_SHAPE[status], layout.pipX, layout.pipY, layout.pipSize);

  return (
    <g data-status={status}>
      <title>{`${o.label}, ${statusWord(status)}`}</title>
      <g transform={rotate}>
        {o.shape === 'circle' ? (
          <ellipse className={outline} cx={cxv} cy={cyv} rx={o.w / 2} ry={o.h / 2} strokeWidth={layout.strokeWidth} />
        ) : (
          <rect className={outline} x={o.x} y={o.y} width={o.w} height={o.h} rx={layout.rx} strokeWidth={layout.strokeWidth} />
        )}
        {layout.barLine && (
          <line className={cx(styles.barLine, styles[status])} {...layout.barLine} strokeWidth={1.2 / unitPx} />
        )}
        {layout.stools.map((s) => (
          <circle key={s.cx} className={styles.stool} cx={s.cx} cy={s.cy} r={s.r} />
        ))}
      </g>
      {pip?.kind === 'circle' && <circle className={cx(styles.pip, styles[status])} cx={pip.cx} cy={pip.cy} r={pip.r} data-pip="circle" />}
      {pip?.kind === 'polygon' && (
        <polygon
          className={cx(styles.pip, styles[status])}
          points={pip.points.map((p) => `${p.x},${p.y}`).join(' ')}
          data-pip={pip.points.length === 4 ? 'diamond' : 'triangle'}
        />
      )}
      <text className={styles.label} x={cxv} y={layout.labelY} fontSize={layout.labelSize}>
        {o.label}
      </text>
      {layout.badgeVisible && (
        <text className={styles.badge} x={cxv} y={layout.badgeY} fontSize={layout.badgeSize}>
          {badge}
        </text>
      )}
    </g>
  );
}
