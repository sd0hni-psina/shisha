import { useState } from 'react';

import * as api from '../../api/endpoints';
import { ApiError, errorText, NetworkError } from '../../api/errors';
import type { Hall } from '../../api/types';
import { FIELD_MAX, FIELD_MIN, FIELD_STEP, HALL_NAME_MAX, SORT_ORDER_MAX } from '../../domain/layout';
import { ru } from '../../i18n/ru';
import { useMeStore } from '../../store/me';
import { Badge, Button, Card, ConfirmDialog, Input, Sheet, Stepper } from '../../ui';
import styles from './LayoutEditor.module.css';

const t = ru.layout.sheet;

type Mode = 'list' | 'create' | 'edit';
type Form = { name: string; w: number; h: number };
type FormErrors = { name?: string; field?: string; other?: string };

const NAME_REASONS: Record<string, string> = { required: t.errors.required, length: t.errors.length, taken: t.errors.taken };

/** Maps a refused hall request to the field it concerns (tech.md §8 v5 reasons). */
function formErrors(err: unknown): FormErrors {
  if (err instanceof ApiError) {
    const fields = err.details?.fields;
    if (err.code === 'validation_failed' && typeof fields === 'object' && fields !== null) {
      const f = fields as Record<string, unknown>;
      const name = typeof f.name === 'string' ? NAME_REASONS[f.name] : undefined;
      const field = 'field_w' in f || 'field_h' in f ? t.errors.range : undefined;
      if (name !== undefined || field !== undefined) {
        return { name, field };
      }
    }
    return { other: errorText(err.code) };
  }
  return { other: err instanceof NetworkError ? ru.profile.offline : errorText('internal') };
}

type HallsSheetProps = {
  open: boolean;
  onClose: () => void;
  halls: Hall[];
  current: Hall | null;
  /** The editor holds unsaved edits: leaving this hall asks first. */
  dirty: boolean;
  onOpen: (hallId: string) => void;
  onHallSaved?: (hall: Hall) => void;
  /** A venue without halls opens straight on the new hall form. */
  startWithCreate?: boolean;
};

/** "Залы" of the layout editor (tech.md §12 v5): switch, create, edit and delete halls. */
export function HallsSheet({ open, onClose, halls, current, dirty, onOpen, onHallSaved, startWithCreate = false }: HallsSheetProps) {
  const reload = useMeStore((s) => s.load);
  const [mode, setMode] = useState<Mode>(startWithCreate ? 'create' : 'list');
  const [form, setForm] = useState<Form>({ name: '', w: 160, h: 100 });
  const [errors, setErrors] = useState<FormErrors>({});
  const [pending, setPending] = useState(false);
  const [switchTo, setSwitchTo] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const show = (next: Mode) => {
    setErrors({});
    if (next === 'create') {
      setForm({ name: '', w: 160, h: 100 });
    }
    if (next === 'edit' && current !== null) {
      setForm({ name: current.name, w: current.field_w, h: current.field_h });
    }
    setMode(next);
  };
  const close = () => {
    show(startWithCreate ? 'create' : 'list');
    onClose();
  };
  const go = (id: string) => {
    onOpen(id);
    close();
  };
  const pick = (id: string) => {
    if (id === current?.id) {
      close();
    } else if (dirty) {
      setSwitchTo(id);
    } else {
      go(id);
    }
  };

  const run = async (request: () => Promise<void>) => {
    setPending(true);
    setErrors({});
    try {
      await request();
    } catch (err) {
      setErrors(formErrors(err));
    } finally {
      setPending(false);
    }
  };

  const create = () =>
    run(async () => {
      const sortOrder = Math.min(SORT_ORDER_MAX, halls.reduce((max, h) => Math.max(max, h.sort_order + 1), 0));
      const hall = await api.createHall({ name: form.name, field_w: form.w, field_h: form.h, sort_order: sortOrder });
      await reload();
      // With unsaved edits the new hall waits in the list; switching to it asks first.
      if (dirty) {
        show('list');
      } else {
        go(hall.id);
      }
    });

  const update = () =>
    run(async () => {
      if (current === null) {
        return;
      }
      const hall = await api.updateHall(current.id, { name: form.name, field_w: form.w, field_h: form.h });
      onHallSaved?.(hall);
      await reload();
      show('list');
    });

  const remove = () =>
    run(async () => {
      setConfirmDelete(false);
      if (current === null) {
        return;
      }
      await api.deleteHall(current.id);
      // The screen falls back to the first remaining hall once GET /me no longer lists this one.
      await reload();
      close();
    });

  const formBody = (
    <div className={styles.sheetForm}>
      <Input label={t.name} value={form.name} onChange={(name) => setForm({ ...form, name })} error={errors.name} maxLength={HALL_NAME_MAX} />
      <Stepper label={t.width} value={form.w} min={FIELD_MIN} max={FIELD_MAX} step={FIELD_STEP} onChange={(w) => setForm({ ...form, w })} />
      <Stepper label={t.height} value={form.h} min={FIELD_MIN} max={FIELD_MAX} step={FIELD_STEP} onChange={(h) => setForm({ ...form, h })} />
      {(errors.field ?? errors.other) !== undefined && (
        <p className={styles.error} role="alert">
          {errors.field ?? errors.other}
        </p>
      )}
    </div>
  );

  const back = !startWithCreate || halls.length > 0 ? <Button title={t.toList} onClick={() => show('list')} variant="ghost" size="md" /> : null;

  return (
    <>
      <Sheet open={open} onClose={close} title={mode === 'create' ? t.create : mode === 'edit' ? t.edit : t.title}>
        {mode === 'list' && (
          <div className={styles.sheetList}>
            {halls.map((h) => (
              <Card key={h.id} onClick={() => pick(h.id)}>
                <div className={styles.hallRow}>
                  <span className={styles.hallName}>{h.name}</span>
                  <span className={styles.muted}>{t.size(h.field_w, h.field_h)}</span>
                  {h.id === current?.id && <Badge title={t.current} tone="accent" icon="check" />}
                </div>
              </Card>
            ))}
            <Button title={t.create} onClick={() => show('create')} variant="sec" size="md" icon="plus" />
            {current !== null && <Button title={t.edit} onClick={() => show('edit')} variant="sec" size="md" icon="settings" />}
          </div>
        )}
        {mode === 'create' && (
          <div className={styles.sheetList}>
            {formBody}
            <Button title={t.createAction} onClick={() => void create()} variant="pri" size="lg" loading={pending} />
            {back}
          </div>
        )}
        {mode === 'edit' && current !== null && (
          <div className={styles.sheetList}>
            {formBody}
            <Button title={t.saveAction} onClick={() => void update()} variant="pri" size="lg" loading={pending} />
            <Button title={t.delete} onClick={() => setConfirmDelete(true)} variant="gdan" size="md" icon="trash" disabled={pending} />
            {back}
          </div>
        )}
      </Sheet>
      <ConfirmDialog
        open={switchTo !== null}
        title={ru.layout.switchHall.title}
        message={ru.layout.switchHall.message}
        confirmTitle={ru.layout.switchHall.confirm}
        onConfirm={() => {
          const id = switchTo;
          setSwitchTo(null);
          if (id !== null) {
            go(id);
          }
        }}
        onCancel={() => setSwitchTo(null)}
        destructive
      />
      <ConfirmDialog
        open={confirmDelete}
        title={t.deleteTitle}
        message={t.deleteMessage(current?.name ?? '')}
        confirmTitle={t.deleteConfirm}
        onConfirm={() => void remove()}
        onCancel={() => setConfirmDelete(false)}
        destructive
      />
    </>
  );
}
