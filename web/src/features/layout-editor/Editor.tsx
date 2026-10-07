import { useEffect, useReducer, useRef, useState } from 'react';
import { useBlocker, useNavigate } from 'react-router';

import * as api from '../../api/endpoints';
import { ApiError, errorText, NetworkError } from '../../api/errors';
import type { Hall, HallObject, ObjectKind, ObjectPatch } from '../../api/types';
import {
  addObject,
  applyEdits,
  duplicateObject,
  editCount,
  keepInside,
  labelIssues,
  newObject,
  overlaps,
  removeObject,
  updateObject,
  type Edits,
} from '../../domain/layout';
import { ru } from '../../i18n/ru';
import { useHallStore } from '../../store/hall';
import { selectHall, selectHookahs, selectObjects } from '../../store/selectors';
import {
  AppBar,
  Badge,
  Button,
  Chip,
  ConfirmDialog,
  EmptyState,
  HallMap,
  IconButton,
  MiniMap,
  Screen,
  Spinner,
  Toast,
  ToolButton,
  zoomFactor,
  type MapViewport,
  type Tone,
} from '../../ui';
import { OfflineBanner } from '../offline/OfflineBanner';
import { useBrowserOffline } from '../offline/offline';
import { HallsSheet } from './HallsSheet';
import { EMPTY_HISTORY, historyReducer } from './history';
import { Inspector } from './Inspector';
import { saveDraft } from './save';
import styles from './LayoutEditor.module.css';

const t = ru.layout;
const TOAST_MS = 4000;
const NO_STATUSES = {};

type Notice = { message: string; tone: Tone };

/** The text of a failed save: a taken label is named as such, the rest by its code. */
function saveError(err: unknown): string {
  if (err instanceof ApiError) {
    const fields = err.details?.fields;
    if (err.code === 'validation_failed' && typeof fields === 'object' && fields !== null && 'label' in fields && fields.label === 'taken') {
      return t.inspector.issues.taken;
    }
    return errorText(err.code);
  }
  if (err instanceof NetworkError) {
    return ru.profile.offline;
  }
  return errorText('internal');
}

type EditorProps = { hall: Hall; halls: Hall[]; onOpenHall: (id: string) => void };

/** The editor of one hall: a draft over the live objects of the hall room, saved on request. */
export function Editor({ hall: initialHall, halls, onOpenHall }: EditorProps) {
  const navigate = useNavigate();
  const startHall = useHallStore((s) => s.startHall);
  const stopHall = useHallStore((s) => s.stopHall);
  const applyLayoutAnswer = useHallStore((s) => s.applyLayoutAnswer);
  const liveHall = useHallStore(selectHall);
  const objects = useHallStore(selectObjects);
  const hookahs = useHallStore(selectHookahs);

  const [history, dispatch] = useReducer(historyReducer, EMPTY_HISTORY);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewport, setViewport] = useState<MapViewport | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const offline = useBrowserOffline();
  const tempIds = useRef(0);

  useEffect(() => {
    startHall(initialHall.id);
    return () => stopHall();
  }, [initialHall.id, startHall, stopHall]);

  useEffect(() => {
    if (notice === null) {
      return undefined;
    }
    const timer = setTimeout(() => setNotice(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const loaded = liveHall?.id === initialHall.id;
  const hall = loaded ? liveHall : initialHall;
  const field = { w: hall.field_w, h: hall.field_h };
  const base = loaded ? objects : [];
  const edits = history.present;
  const shown = applyEdits(base, edits);
  const count = editCount(base, edits);
  const issues = labelIssues(shown);
  const pairs = overlaps(shown);
  const warnIds = [...new Set(pairs.flatMap(([a, b]) => [a.id, b.id]))];
  const selected = shown.find((o) => o.id === selectedId);
  const busy = new Set(hookahs.map((h) => h.object_id));

  const blocker = useBlocker(({ currentLocation, nextLocation }) => count > 0 && !saving && currentLocation.pathname !== nextLocation.pathname);

  const edit = (next: Edits, key?: string) => dispatch({ type: 'edit', next, key });
  const change = (id: string, patch: ObjectPatch, key?: string) => {
    const current = shown.find((o) => o.id === id);
    if (current === undefined) {
      return;
    }
    // A wider or taller object stays inside the field instead of failing the save.
    const inside = keepInside({ ...current, ...patch }, field);
    edit(updateObject(base, edits, id, inside === null ? patch : { ...patch, ...inside }), key);
  };
  const nextId = () => {
    tempIds.current += 1;
    return `new-${tempIds.current}`;
  };
  const center = viewport === null ? { x: field.w / 2, y: field.h / 2 } : { x: viewport.x + viewport.w / 2, y: viewport.y + viewport.h / 2 };
  const add = (kind: ObjectKind) => {
    const o = newObject(nextId(), hall.id, kind, shown, center, field);
    edit(addObject(edits, o));
    setSelectedId(o.id);
  };
  const duplicate = (source: HallObject) => {
    const o = duplicateObject(nextId(), source, shown, field);
    edit(addObject(edits, o));
    setSelectedId(o.id);
  };
  const remove = (o: HallObject) => {
    if (busy.has(o.id)) {
      setNotice({ message: errorText('table_busy'), tone: 'red' });
      return;
    }
    edit(removeObject(edits, o.id));
    setSelectedId(null);
  };

  const save = async () => {
    if (Object.keys(issues).length > 0) {
      setNotice({ message: t.labelsInvalid, tone: 'red' });
      return;
    }
    setSaving(true);
    const res = await saveDraft(hall.id, base, edits, api, applyLayoutAnswer);
    dispatch({ type: 'saved', rest: res.edits });
    if (selectedId !== null && res.created[selectedId] !== undefined) {
      setSelectedId(res.created[selectedId]);
    }
    setSaving(false);
    setNotice(res.error === null ? { message: t.saved, tone: 'green' } : { message: saveError(res.error), tone: 'red' });
  };

  const first = pairs[0];
  const overlapText = first === undefined ? null : t.overlap(first[0].label, first[1].label, pairs.length - 1);

  return (
    <Screen>
      <AppBar
        left={<IconButton icon="back" onClick={() => void navigate(`/hall/${hall.id}`)} ariaLabel={t.back} />}
        title={t.title}
        subtitle={t.subtitle(hall.name, hall.field_w, hall.field_h)}
        right={
          <>
            {count > 0 && <Badge title={t.edits(count)} tone="yellow" icon="clock" />}
            {viewport !== null && <Badge title={t.zoom(zoomFactor(viewport, field.w, field.h))} tone="neutral" icon="pinch" />}
            <IconButton icon="undo" onClick={() => dispatch({ type: 'undo' })} ariaLabel={t.undo} disabled={history.past.length === 0 || saving} />
            <IconButton icon="redo" onClick={() => dispatch({ type: 'redo' })} ariaLabel={t.redo} disabled={history.future.length === 0 || saving} />
            <IconButton icon="list" onClick={() => setSheetOpen(true)} ariaLabel={t.halls} />
            <Button title={t.save} onClick={() => void save()} variant="pri" size="sm" icon="save" loading={saving} disabled={count === 0 || offline} />
          </>
        }
      />
      <OfflineBanner show={offline} />
      <div className={styles.body}>
        <nav className={styles.rail} aria-label={t.toolsLabel}>
          <ToolButton icon="cursor" title={t.tools.select} onClick={() => setSelectedId(null)} active />
          <ToolButton icon="plus" title={t.tools.table} onClick={() => add('table')} disabled={!loaded} />
          <ToolButton icon="bar" title={t.tools.bar} onClick={() => add('bar_seat')} disabled={!loaded} />
          <ToolButton icon="wall" title={t.tools.wall} onClick={() => add('partition')} disabled={!loaded} />
          <ToolButton icon="copy" title={t.tools.copy} onClick={() => selected !== undefined && duplicate(selected)} disabled={selected === undefined} />
          <ToolButton icon="trash" title={t.tools.delete} onClick={() => selected !== undefined && remove(selected)} danger disabled={selected === undefined} />
        </nav>
        <div className={styles.mapArea}>
          <div className={styles.map}>
            {loaded ? (
              <HallMap
                objects={shown}
                statuses={NO_STATUSES}
                fieldW={field.w}
                fieldH={field.h}
                editable
                selectedId={selectedId ?? undefined}
                warnIds={warnIds}
                onObjectTap={setSelectedId}
                onBackgroundTap={() => setSelectedId(null)}
                onObjectMove={(id, x, y) => change(id, { x, y })}
                onObjectResize={(id, r) => change(id, r)}
                onObjectRotate={(id, rotation) => change(id, { rotation })}
                onViewportChange={setViewport}
              />
            ) : (
              <div className={styles.center}>
                <Spinner size={32} />
              </div>
            )}
            <div className={styles.chips}>
              <Chip title={t.pinchHint} icon="pinch" />
              {overlapText !== null && <Chip title={overlapText} icon="alert" warn />}
            </div>
            {loaded && viewport !== null && (
              <span className={styles.mini}>
                <MiniMap objects={shown} fieldW={field.w} fieldH={field.h} viewport={viewport} />
              </span>
            )}
          </div>
        </div>
        <Inspector object={selected} issue={selected === undefined ? undefined : issues[selected.id]} field={field} onChange={change} />
      </div>
      <div className={styles.portrait}>
        <EmptyState icon="pinch" title={t.rotate.title} message={t.rotate.message} />
      </div>
      {notice !== null && (
        <div className={styles.toast}>
          <Toast message={notice.message} tone={notice.tone} />
        </div>
      )}
      <HallsSheet open={sheetOpen} onClose={() => setSheetOpen(false)} halls={halls} current={hall} dirty={count > 0} onOpen={onOpenHall} onHallSaved={(h) => applyLayoutAnswer({ hall: h })} />
      <ConfirmDialog
        open={blocker.state === 'blocked'}
        title={t.leave.title}
        message={t.leave.message}
        confirmTitle={t.leave.confirm}
        onConfirm={() => blocker.proceed?.()}
        onCancel={() => blocker.reset?.()}
        destructive
      />
    </Screen>
  );
}
