import { useEffect, useMemo, useState } from 'react';

import { finishHookah, transferHookah } from '../../api/endpoints';
import type { FinishReason, HallObject, Hookah, ServiceEvent } from '../../api/types';
import { clockTime, formatClock } from '../../domain/countdown';
import { confirmableEvents, hallTasks, hookahStatus, lifeProgress } from '../../domain/tasks';
import { ru } from '../../i18n/ru';
import { useHallStore } from '../../store/hall';
import { useMeStore } from '../../store/me';
import { selectHall, selectHookahs, selectObjects } from '../../store/selectors';
import { Badge, Button, Card, Icon, Ring, SegmentedControl, Sheet, STATUS_ICON, statusTone, statusWord, TaskRow, useServerSecond, type Tone } from '../../ui';
import { deadlineText, objectName, taskTitle } from '../hall/format';
import { useNotice } from '../hall/notice';
import { useOffline } from '../offline/offline';
import { useStationMode } from '../station/station';
import { failureNotice, StartAttempt, useTaskActions } from './actions';
import { TransferPicker, type TransferTarget } from './TransferPicker';
import styles from './ObjectSheet.module.css';

const t = ru.hookah;

const REASONS: FinishReason[] = ['guest_left', 'replaced', 'mistake', 'shift_end'];

type Mode = 'main' | 'transfer' | 'finish';
// tech.md §12 v13 (P8): "Сейчас" by default, seconds the body of POST /objects/:id/hookah carries.
type StartOffset = '0' | '120' | '300';

type Props = { hallId: string; objectId: string; onClose: () => void };

/**
 * The object sheet of tech.md §12 v6 over the hall map: start on a free table or bar seat; the ring,
 * facts, current task with «Беру» and «Выполнено» and the timeline of a live hookah; transfer and finish.
 */
export function ObjectSheet({ hallId, objectId, onClose }: Props) {
  const hall = useHallStore(selectHall);
  const objects = useHallStore(selectObjects);
  const hookahs = useHallStore(selectHookahs);
  const object = objects.find((o) => o.id === objectId);
  const loaded = hall?.id === hallId;
  const gone = loaded && (object === undefined || object.kind === 'partition');

  // A partition, an archived object or a stale link: there is nothing to open (tech.md §12 v6).
  useEffect(() => {
    if (gone) {
      onClose();
    }
  }, [gone, onClose]);

  if (!loaded || object === undefined || object.kind === 'partition') {
    return null;
  }
  const hookah = hookahs.find((h) => h.object_id === objectId);
  // A new key per object: the sheet of another object never inherits a pending start.
  return <Body key={object.id} hallName={hall.name} object={object} hookah={hookah} onClose={onClose} />;
}

type BodyProps = { hallName: string; object: HallObject; hookah: Hookah | undefined; onClose: () => void };

function Body({ hallName, object, hookah, onClose }: BodyProps) {
  const apply = useHallStore((s) => s.applyHookahAnswer);
  const show = useNotice((s) => s.show);
  const [mode, setMode] = useState<Mode>('main');
  const [busy, setBusy] = useState<string | null>(null);
  const [startOffset, setStartOffset] = useState<StartOffset>('0');
  // tech.md §12 v8: no mutation while the link is down; reading the sheet still works.
  const offline = useOffline();
  // tech.md §12 v13 (P10): an unconfirmed master reads the object as usual, but takes no action on it.
  const confirmed = useMeStore((s) => s.me?.staff.confirmed ?? false);
  const attempt = useMemo(() => new StartAttempt(object.id), [object.id]);
  const name = objectName(object);

  const start = async (): Promise<boolean> => {
    setBusy('start');
    try {
      apply(await attempt.run(Number(startOffset)));
      return true;
    } catch (err) {
      show(failureNotice(err, () => void start()));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const transfer = async (h: Hookah, to: TransferTarget) => {
    setBusy(to.id);
    try {
      apply(await transferHookah(h.id, { to_object_id: to.id }));
      show({ message: t.transferred(to.name), tone: 'green' });
      onClose();
    } catch (err) {
      show(failureNotice(err, () => void transfer(h, to)));
    } finally {
      setBusy(null);
    }
  };

  // «Замена» finishes the hookah and starts a new one on the same object at once (tech.md §12 v6).
  const finish = async (h: Hookah, reason: FinishReason) => {
    setBusy(reason);
    try {
      apply(await finishHookah(h.id, { reason }));
    } catch (err) {
      show(failureNotice(err, () => void finish(h, reason)));
      setBusy(null);
      return;
    }
    setBusy(null);
    if (reason !== 'replaced') {
      show({ message: t.finished, tone: 'green' });
      onClose();
      return;
    }
    setMode('main');
    if (await start()) {
      show({ message: t.replaced, tone: 'green' });
    }
  };

  if (hookah === undefined || mode === 'main') {
    return (
      <Sheet
        open
        onClose={onClose}
        title={name}
        footer={
          !confirmed ? undefined : hookah === undefined ? (
            <Button title={t.start} onClick={() => void start()} variant="pri" size="lg" icon="flame" loading={busy === 'start'} disabled={offline} />
          ) : (
            <>
              <Button title={t.transfer} onClick={() => setMode('transfer')} variant="sec" size="lg" icon="swap" disabled={offline} />
              <Button title={t.finish} onClick={() => setMode('finish')} variant="dan" size="md" icon="stop" disabled={offline} />
            </>
          )
        }
      >
        {hookah === undefined ? (
          <FreeBody object={object} startOffset={startOffset} onStartOffset={setStartOffset} confirmed={confirmed} />
        ) : (
          <LiveBody object={object} hookah={hookah} />
        )}
      </Sheet>
    );
  }

  if (mode === 'transfer') {
    return (
      <Sheet open onClose={() => setMode('main')} title={t.transferTitle}>
        <TransferPicker hallName={hallName} from={object.id} busy={busy} offline={offline} onPick={(to) => void transfer(hookah, to)} />
      </Sheet>
    );
  }

  return (
    <Sheet open onClose={() => setMode('main')} title={t.finishTitle}>
      <div className={styles.stack}>
        <p className={styles.hint}>{t.finishHint}</p>
        {REASONS.map((r) => (
          <Button
            key={r}
            title={t.reasons[r]}
            onClick={() => void finish(hookah, r)}
            variant={r === 'guest_left' ? 'dan' : 'sec'}
            size="md"
            loading={busy === r}
            disabled={offline || (busy !== null && busy !== r)}
          />
        ))}
      </div>
    </Sheet>
  );
}

const START_OFFSETS: { value: StartOffset; label: string }[] = [
  { value: '0', label: t.startOffset.now },
  { value: '120', label: t.startOffset.back2 },
  { value: '300', label: t.startOffset.back5 },
];

type FreeBodyProps = { object: HallObject; startOffset: StartOffset; onStartOffset: (v: StartOffset) => void; confirmed: boolean };

function FreeBody({ object, startOffset, onStartOffset, confirmed }: FreeBodyProps) {
  return (
    <div className={styles.stack}>
      <div className={styles.facts}>
        <Badge title={statusWord('free')} tone="neutral" />
        <Badge title={t.seats(object.seats)} tone="neutral" icon="user" />
      </div>
      {confirmed && <SegmentedControl options={START_OFFSETS} value={startOffset} onChange={onStartOffset} />}
    </div>
  );
}

const EVENT_TONE: Record<ServiceEvent['state'], Tone> = {
  confirmed: 'green',
  due: 'yellow',
  missed: 'neutral',
  cancelled: 'neutral',
  pending: 'neutral',
};

function LiveBody({ object, hookah }: { object: HallObject; hookah: Hookah }) {
  const now = useServerSecond();
  const timeZone = useMeStore((s) => s.me?.venue.timezone ?? 'UTC');
  const status = hookahStatus(hookah, now);
  const left = Date.parse(hookah.expires_at) - now;
  const current = hallTasks([object], [hookah], now)[0];
  const events = [...hookah.events].sort((a, b) => a.seq - b.seq);
  const actions = useTaskActions();
  const offline = useOffline();
  // tech.md §12 v13 (P10): an unconfirmed master reads the timeline as usual, but takes no action on it.
  const confirmed = useMeStore((s) => s.me?.staff.confirmed ?? false);
  const confirmable = confirmableEvents(hookah);
  // tech.md §10 v12 (P6): Station mode grows the current task's own «Беру»/«Выполнено» from md to lg;
  // the smaller ones of the timeline below stay as they are, same as a list row elsewhere.
  const station = useStationMode();
  const currentSize = station ? 'lg' : 'md';

  const claimButton = (eventId: string, size: 'lg' | 'md' | 'sm') => (
    <Button title={ru.ui.claim} onClick={() => actions.claim(eventId)} variant="sec" size={size} icon="hand" loading={actions.busy === `claim:${eventId}`} disabled={offline} />
  );
  const confirmButton = (eventId: string, variant: 'pri' | 'ghost', size: 'lg' | 'md' | 'sm') => (
    <Button title={t.confirm} onClick={() => actions.confirm(eventId)} variant={variant} size={size} icon="check" loading={actions.busy === `confirm:${eventId}`} disabled={offline} />
  );
  const takerBadge = (name: string) => <Badge title={name} tone="accent" icon="hand" />;

  // tech.md §12 v7: the timeline offers «Выполнено» where the server takes it and names the taker.
  const rowRight = (e: ServiceEvent) => {
    const open = e.state === 'due' || e.state === 'pending';
    const name = open ? e.claimed_by_name : null;
    const showConfirm = confirmed && confirmable.has(e.id);
    if (name === null && !showConfirm) {
      return undefined;
    }
    return (
      <span className={styles.rowActions}>
        {name !== null && takerBadge(name)}
        {showConfirm && confirmButton(e.id, 'ghost', 'sm')}
      </span>
    );
  };

  const eventLine = (e: ServiceEvent): { words: string; tone: Tone } => {
    switch (e.state) {
      case 'confirmed':
        return { words: t.eventState.confirmed(e.confirmed_at === null ? '' : clockTime(Date.parse(e.confirmed_at), timeZone)), tone: 'green' };
      case 'due':
        return { words: t.eventState.due, tone: now >= Date.parse(e.due_at) + hookah.grace_sec * 1000 ? 'red' : 'yellow' };
      case 'pending':
        return { words: t.eventState.pending(formatClock(Math.max(0, Date.parse(e.due_at) - now))), tone: EVENT_TONE.pending };
      default:
        return { words: t.eventState[e.state], tone: EVENT_TONE[e.state] };
    }
  };

  return (
    <div className={styles.stack}>
      <div className={styles.facts}>
        <Badge title={statusWord(status)} tone={statusTone(status)} icon={STATUS_ICON[status] ?? undefined} />
        <Badge title={t.seats(object.seats)} tone="neutral" icon="user" />
      </div>
      <Card tone={status}>
        <div className={styles.timer}>
          <Ring progress={lifeProgress(hookah, now)} centerText={deadlineText(Date.parse(hookah.expires_at), now)} centerHint={left < 0 ? t.ringOver : t.ringLeft} tone={status} />
          <div className={styles.facts}>
            <Badge title={t.startedAt(clockTime(Date.parse(hookah.started_at), timeZone))} tone="accent" icon="clock" />
            <Badge title={t.startedBy(hookah.started_by_name)} tone="accent" icon="user" />
          </div>
        </div>
      </Card>
      {current !== undefined && (
        <Card tone={current.tone === 'red' ? 'red' : 'yellow'}>
          <div className={styles.current}>
            <span className={current.tone === 'red' ? styles.red : styles.yellow}>
              <Icon name={current.tone === 'red' ? 'alert' : 'clock'} size={24} />
            </span>
            <div className={styles.currentText}>
              <span className={styles.currentTitle}>{taskTitle(current)}</span>
              <span className={styles.mono}>{deadlineText(current.deadlineMs, now)}</span>
            </div>
          </div>
          {current.eventId !== null && (current.claimedBy !== null || confirmed) && (
            <div className={styles.currentActions}>
              {current.claimedBy !== null ? <span className={styles.taker}>{takerBadge(current.claimedBy)}</span> : claimButton(current.eventId, currentSize)}
              {confirmed && current.confirmable && confirmButton(current.eventId, 'pri', currentSize)}
            </div>
          )}
        </Card>
      )}
      <section className={styles.stack}>
        <h3 className={styles.heading}>{t.timeline}</h3>
        <Card>
          {events.map((e) => {
            const line = eventLine(e);
            return <TaskRow key={e.id} objectLabel={e.title} title={line.words} timeText="" tone={line.tone} right={rowRight(e)} />;
          })}
        </Card>
      </section>
    </div>
  );
}
