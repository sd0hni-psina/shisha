import { useCallback, useEffect, useState } from 'react';
import { useBlocker, useNavigate } from 'react-router';

import { getPlan, savePlan } from '../../api/endpoints';
import { ApiError, errorText, NetworkError, planInvalidDetails } from '../../api/errors';
import type { Plan, PlanInvalidDetails, PlanStep } from '../../api/types';
import { PLAN_LIMITS, validatePlan } from '../../domain/plan';
import { ru } from '../../i18n/ru';
import { useMeStore } from '../../store/me';
import {
  AppBar,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Input,
  Screen,
  SegmentedControl,
  Sheet,
  Spinner,
  Stepper,
  TaskRow,
  Toast,
  type Tone,
} from '../../ui';
import { OfflineBanner } from '../offline/OfflineBanner';
import { useBrowserOffline } from '../offline/offline';
import {
  ADDABLE_KINDS,
  addStep,
  defaultRepeat,
  fromMinutes,
  offsetLabel,
  preview,
  removeStep,
  samePlan,
  setRepeat,
  toMinutes,
  updateStep,
  type AddableKind,
} from './draft';
import styles from './PlanScreen.module.css';

const t = ru.plan;
const TOAST_MS = 4000;
const ACTION_TOAST_MS = 8000;

type Load = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; saved: Plan };
type Notice = { message: string; tone: Tone; actionTitle?: string; onAction?: () => void };

function loadError(err: unknown): string {
  if (err instanceof ApiError) {
    return errorText(err.code);
  }
  return err instanceof NetworkError ? t.offline : errorText('internal');
}

/**
 * /settings/plan (tech.md §12 v8): owner and admin edit the service plan, see the first ten tasks it
 * gives and save it. The reason of plan_invalid, local or from the server, stands under its field.
 */
export default function PlanScreen() {
  const navigate = useNavigate();
  const meStatus = useMeStore((s) => s.status);
  const me = useMeStore((s) => s.me);
  const loadMe = useMeStore((s) => s.load);
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (meStatus === 'idle') {
      void loadMe();
    }
  }, [meStatus, loadMe]);

  const editsPlan = me?.staff.role === 'owner' || me?.staff.role === 'admin';
  useEffect(() => {
    if (!editsPlan) {
      return undefined;
    }
    const abort = new AbortController();
    getPlan(abort.signal).then(
      (saved) => setLoad({ status: 'ready', saved }),
      (error: unknown) => {
        if (!abort.signal.aborted) {
          setLoad({ status: 'error', error });
        }
      },
    );
    return () => abort.abort();
  }, [editsPlan, attempt]);

  const back = <IconButton icon="back" onClick={() => void navigate('/settings/profile')} ariaLabel={t.back} />;
  if (meStatus === 'error') {
    return (
      <Screen>
        <AppBar title={t.title} left={back} />
        <EmptyState icon="alert" title={t.errorTitle} message={t.offline} actionTitle={t.retry} onAction={() => void loadMe()} />
      </Screen>
    );
  }
  if (me === null) {
    return (
      <Screen>
        <AppBar title={t.title} left={back} />
        <div className={styles.center}>
          <Spinner size={32} />
        </div>
      </Screen>
    );
  }
  if (!editsPlan) {
    return (
      <Screen>
        <AppBar title={t.title} left={back} />
        <EmptyState icon="alert" title={t.forbidden.title} message={t.forbidden.message} actionTitle={t.forbidden.action} onAction={() => void navigate('/settings/profile')} />
      </Screen>
    );
  }
  if (load.status !== 'ready') {
    return (
      <Screen>
        <AppBar title={t.title} subtitle={me.venue.name} left={back} />
        {load.status === 'loading' ? (
          <div className={styles.center}>
            <Spinner size={32} />
          </div>
        ) : (
          <EmptyState
            icon="alert"
            title={t.errorTitle}
            message={loadError(load.error)}
            actionTitle={t.retry}
            onAction={() => {
              setLoad({ status: 'loading' });
              setAttempt((n) => n + 1);
            }}
          />
        )}
      </Screen>
    );
  }
  // The saved plan lives here, so a retry of the load and a save both hand the editor the server's plan.
  return <Editor venueName={me.venue.name} saved={load.saved} onSaved={(saved) => setLoad({ status: 'ready', saved })} />;
}

type EditorProps = { venueName: string; saved: Plan; onSaved: (plan: Plan) => void };

function Editor({ venueName, saved, onSaved }: EditorProps) {
  const navigate = useNavigate();
  const offline = useBrowserOffline();
  const [draft, setDraft] = useState(saved);
  const [serverIssue, setServerIssue] = useState<PlanInvalidDetails | null>(null);
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    if (notice === null) {
      return undefined;
    }
    const timer = setTimeout(() => setNotice(null), notice.onAction === undefined ? TOAST_MS : ACTION_TOAST_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const dirty = !samePlan(draft, saved);
  const localIssue = validatePlan(draft);
  const issue = localIssue ?? serverIssue;
  const errorAt = (field: string) => (issue !== null && issue.field === field ? t.reasons[issue.reason] : undefined);
  const stepsError = errorAt('steps');
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !saving && currentLocation.pathname !== nextLocation.pathname);

  const edit = (next: Plan) => {
    setDraft(next);
    // The server spoke about the plan it got; any edit makes that answer stale.
    setServerIssue(null);
  };

  const save = useCallback(async () => {
    setSaving(true);
    try {
      const answer = await savePlan(draft);
      setNotice({ message: t.saved, tone: 'green' });
      setServerIssue(null);
      onSaved(answer);
      setDraft(answer);
    } catch (err) {
      const details = planInvalidDetails(err);
      if (details !== null) {
        setServerIssue(details);
      } else if (err instanceof ApiError) {
        setNotice({ message: errorText(err.code), tone: 'red' });
      } else {
        setNotice({ message: t.offline, tone: 'red', actionTitle: t.retry, onAction: () => void save() });
      }
    } finally {
      setSaving(false);
    }
  }, [draft, onSaved]);

  const rows = preview(draft);

  return (
    <Screen scroll>
      <AppBar
        title={t.title}
        subtitle={venueName}
        left={<IconButton icon="back" onClick={() => void navigate('/settings/profile')} ariaLabel={t.back} />}
        right={<Button title={t.save} onClick={() => void save()} variant="pri" size="sm" icon="check" loading={saving} disabled={!dirty || localIssue !== null || offline} />}
      />
      <OfflineBanner show={offline} />
      <div className={styles.body}>
        <Card>
          <section className={styles.section}>
            <h2 className={styles.heading}>{t.steps}</h2>
            {stepsError !== undefined && (
              <p className={styles.error} role="alert">
                {stepsError}
              </p>
            )}
            {draft.steps.map((step, i) => (
              <StepEditor key={i} step={step} index={i} errorAt={errorAt} onChange={(next) => edit(next(draft))} />
            ))}
            <Button title={t.add} onClick={() => setAdding(true)} variant="sec" size="md" icon="plus" disabled={draft.steps.length >= PLAN_LIMITS.steps.max} />
          </section>
        </Card>
        <Card>
          <section className={styles.section}>
            <h2 className={styles.heading}>{t.thresholds}</h2>
            <Stepper
              label={t.warn}
              value={draft.warn_before_sec}
              min={PLAN_LIMITS.warn.min}
              max={PLAN_LIMITS.warn.max}
              step={30}
              onChange={(v) => edit({ ...draft, warn_before_sec: v })}
              error={errorAt('warn_before_sec')}
            />
            <Stepper
              label={t.grace}
              value={draft.grace_sec}
              min={PLAN_LIMITS.grace.min}
              max={PLAN_LIMITS.grace.max}
              step={30}
              onChange={(v) => edit({ ...draft, grace_sec: v })}
              error={errorAt('grace_sec')}
            />
            <Stepper
              label={t.escalateAfter}
              value={draft.escalate_after_sec}
              min={PLAN_LIMITS.escalateAfter.min}
              max={PLAN_LIMITS.escalateAfter.max}
              step={30}
              onChange={(v) => edit({ ...draft, escalate_after_sec: v })}
              error={errorAt('escalate_after_sec')}
            />
            <Stepper
              label={t.missed}
              value={toMinutes(draft.missed_after_sec)}
              min={1}
              max={toMinutes(PLAN_LIMITS.missedMax)}
              step={1}
              onChange={(v) => edit({ ...draft, missed_after_sec: fromMinutes(v) })}
              error={errorAt('missed_after_sec')}
            />
            <Stepper
              label={t.pushRepeat}
              value={draft.push_repeat_sec}
              min={PLAN_LIMITS.pushRepeat.min}
              max={PLAN_LIMITS.pushRepeat.max}
              step={30}
              onChange={(v) => edit({ ...draft, push_repeat_sec: v })}
              error={errorAt('push_repeat_sec')}
            />
            <Stepper
              label={t.pushAttempts}
              value={draft.push_max_attempts}
              min={PLAN_LIMITS.pushAttempts.min}
              max={PLAN_LIMITS.pushAttempts.max}
              step={1}
              onChange={(v) => edit({ ...draft, push_max_attempts: v })}
              error={errorAt('push_max_attempts')}
            />
          </section>
        </Card>
        <section className={styles.previewSection}>
          <h2 className={styles.heading}>{t.preview}</h2>
          {issue !== null ? (
            <p className={styles.hint}>{t.previewBroken}</p>
          ) : (
            <Card>
              {rows.map((r, i) => (
                <TaskRow key={i} objectLabel={offsetLabel(r.offsetSec)} title={r.title} timeText="" tone={r.kind === 'expire' ? 'red' : 'neutral'} />
              ))}
            </Card>
          )}
        </section>
      </div>
      {notice !== null && (
        <div className={styles.toast}>
          <Toast message={notice.message} tone={notice.tone} actionTitle={notice.actionTitle} onAction={notice.onAction === undefined ? undefined : () => (setNotice(null), notice.onAction?.())} />
        </div>
      )}
      <Sheet open={adding} onClose={() => setAdding(false)} title={t.addTitle}>
        <div className={styles.kinds}>
          {ADDABLE_KINDS.map((kind: AddableKind) => (
            <Button
              key={kind}
              title={t.kinds[kind]}
              onClick={() => {
                setAdding(false);
                edit(addStep(draft, kind, t.defaultTitles[kind]));
              }}
              variant="sec"
              size="md"
            />
          ))}
        </div>
      </Sheet>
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

type StepProps = {
  step: PlanStep;
  index: number;
  errorAt: (field: string) => string | undefined;
  onChange: (next: (plan: Plan) => Plan) => void;
};

function StepEditor({ step, index, errorAt, onChange }: StepProps) {
  const field = (name: string) => errorAt(`steps[${index}].${name}`);
  const expire = step.kind === 'expire';
  const repeats = step.repeat_every_sec !== undefined;
  const kindError = field('kind');
  return (
    <div className={styles.step}>
      <div className={styles.stepHead}>
        <span className={styles.kind}>{t.kinds[step.kind]}</span>
        {!expire && <IconButton icon="trash" onClick={() => onChange((p) => removeStep(p, index))} ariaLabel={t.remove} />}
      </div>
      {kindError !== undefined && (
        <p className={styles.error} role="alert">
          {kindError}
        </p>
      )}
      <Input label={t.text} value={step.title} onChange={(title) => onChange((p) => updateStep(p, index, { title }))} error={field('title')} maxLength={PLAN_LIMITS.title.max} />
      <Stepper
        label={expire ? t.life : t.at}
        value={toMinutes(step.offset_sec)}
        min={toMinutes(PLAN_LIMITS.offset.min)}
        max={toMinutes(PLAN_LIMITS.offset.max)}
        step={1}
        onChange={(v) => onChange((p) => updateStep(p, index, { offset_sec: fromMinutes(v) }))}
        error={field('offset_sec')}
      />
      {!expire && (
        <SegmentedControl
          options={[
            { value: 'once', label: t.once },
            { value: 'repeat', label: t.repeat },
          ]}
          value={repeats ? 'repeat' : 'once'}
          onChange={(v) => onChange((p) => setRepeat(p, index, v === 'repeat' ? defaultRepeat(step) : null))}
        />
      )}
      {(repeats || field('repeat_every_sec') !== undefined) && (
        <Stepper
          label={t.every}
          value={toMinutes(step.repeat_every_sec ?? 0)}
          min={toMinutes(PLAN_LIMITS.repeat.min)}
          max={toMinutes(PLAN_LIMITS.repeat.max)}
          step={1}
          onChange={(v) => onChange((p) => setRepeat(p, index, fromMinutes(v)))}
          error={field('repeat_every_sec')}
        />
      )}
    </div>
  );
}
