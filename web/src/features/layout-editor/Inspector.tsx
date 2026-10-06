import type { HallObject, ObjectPatch } from '../../api/types';
import {
  LABEL_MAX,
  ROTATION_MAX,
  ROTATION_STEP,
  SEATS_MAX,
  SIZE_MAX,
  SIZE_MIN,
  shapeChoice,
  shapePatch,
  type Field,
  type LabelIssue,
  type ShapeChoice,
} from '../../domain/layout';
import { ru } from '../../i18n/ru';
import { Input, SegmentedControl, Slider, Stepper, type SegmentOption } from '../../ui';
import styles from './LayoutEditor.module.css';

const t = ru.layout.inspector;

const SHAPES: SegmentOption<ShapeChoice>[] = [
  { value: 'circle', label: t.shapes.circle, icon: 'circle' },
  { value: 'square', label: t.shapes.square, icon: 'square' },
  { value: 'rect', label: t.shapes.rect, icon: 'rect' },
];

type InspectorProps = {
  object: HallObject | undefined;
  issue: LabelIssue | undefined;
  field: Field;
  /** key groups a run of edits of one control into one undo step. */
  onChange: (id: string, patch: ObjectPatch, key?: string) => void;
};

function title(o: HallObject): string {
  switch (o.kind) {
    case 'table':
      return t.table(o.label);
    case 'bar_seat':
      return t.bar(o.label);
    case 'partition':
      return t.partition;
  }
}

/** Properties of the selected object (tech.md §12 v5). A partition has only size and angle. */
export function Inspector({ object: o, issue, field, onChange }: InspectorProps) {
  if (o === undefined) {
    return (
      <aside className={styles.inspector} aria-label={t.label}>
        <p className={styles.hint}>{t.pick}</p>
      </aside>
    );
  }
  const wall = o.kind === 'partition';
  const set = (patch: ObjectPatch, key?: string) => onChange(o.id, patch, key === undefined ? undefined : `${key}:${o.id}`);
  return (
    <aside className={styles.inspector} aria-label={t.label}>
      <div className={styles.inspectorTitle}>
        <h2 className={styles.objectTitle}>{title(o)}</h2>
        {!wall && <span className={styles.muted}>{t.seatsCount(o.seats)}</span>}
      </div>
      {!wall && (
        <Input label={t.number} value={o.label} onChange={(label) => set({ label }, 'label')} error={issue === undefined ? undefined : t.issues[issue]} maxLength={LABEL_MAX} />
      )}
      {!wall && (
        <>
          <span className={styles.fieldLabel}>{t.shape}</span>
          <SegmentedControl options={SHAPES} value={shapeChoice(o)} onChange={(choice) => set(shapePatch(choice, o))} stacked />
        </>
      )}
      <Stepper label={t.width} value={o.w} min={SIZE_MIN} max={Math.min(SIZE_MAX, field.w)} step={1} onChange={(w) => set({ w }, 'w')} />
      <Stepper label={t.height} value={o.h} min={SIZE_MIN} max={Math.min(SIZE_MAX, field.h)} step={1} onChange={(h) => set({ h }, 'h')} />
      {/* The label wraps the range input, so a screen reader names it "Поворот". */}
      <label className={styles.rotation}>
        <span className={styles.angleRow}>
          <span className={styles.fieldLabel}>{t.rotation}</span>
          <span className={styles.angle}>{ru.map.degrees(o.rotation)}</span>
        </span>
        <Slider value={o.rotation} min={0} max={ROTATION_MAX} step={ROTATION_STEP} ticks onChange={(rotation) => set({ rotation }, 'rotation')} />
      </label>
      {!wall && <Stepper label={t.seats} value={o.seats} min={0} max={SEATS_MAX} step={1} onChange={(seats) => set({ seats }, 'seats')} />}
    </aside>
  );
}
