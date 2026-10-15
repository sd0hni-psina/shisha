import { useEffect } from 'react';

import { ru } from '../../i18n/ru';
import { useHallStore } from '../../store/hall';
import { selectConnection, selectHallName, selectLastEcho, selectSeq, selectStaffOnline } from '../../store/selectors';
import { Badge, Button, Card, type Tone } from '../../ui';
import type { IconName } from '../../ui';
import { useServerSecond } from '../../ui/useServerSecond';
import type { WsStatus } from '../../ws/client';
import { getOffsetMs, serverNow } from '../../ws/clock';
import styles from './ConnectionPanel.module.css';

const t = ru.ws;

const STATUS: Record<WsStatus, { tone: Tone; icon: IconName }> = {
  open: { tone: 'green', icon: 'check' },
  connecting: { tone: 'yellow', icon: 'clock' },
  closed: { tone: 'red', icon: 'alert' },
};

/** Live link to one hall: status, clock offset, last seq and the echo check of slice 0. */
export function ConnectionPanel({ hallId }: { hallId: string }) {
  const startHall = useHallStore((s) => s.startHall);
  const sendEcho = useHallStore((s) => s.sendEcho);
  const connection = useHallStore(selectConnection);
  const seq = useHallStore(selectSeq);
  const hallName = useHallStore(selectHallName);
  const online = useHallStore(selectStaffOnline);
  const lastEcho = useHallStore(selectLastEcho);
  // Re-render every second so the offset shown follows the latest pong.
  useServerSecond();

  // The socket lives at the app level, not with this panel (tech.md §9 v12, T26): startHall only
  // makes sure one exists for hallId, and leaving this screen must not stop it for the rest of the app.
  useEffect(() => {
    startHall(hallId);
  }, [hallId, startHall]);

  const status = STATUS[connection];
  // Round before formatting: toFixed turns -0.04 into "-0.0".
  const offset = (Math.round(getOffsetMs() / 100) / 10 + 0).toFixed(1);

  return (
    <Card>
      <div className={styles.panel}>
        <div className={styles.head}>
          <h2 className={styles.title}>{t.title}</h2>
          <Badge title={t.status[connection]} tone={status.tone} icon={status.icon} />
        </div>
        <dl className={styles.facts}>
          <dt>{t.hall}</dt>
          <dd>{hallName ?? t.unknown}</dd>
          <dt>{t.offset}</dt>
          <dd className={styles.mono}>{t.offsetValue(offset)}</dd>
          <dt>{t.seq}</dt>
          <dd className={styles.mono}>{seq ?? t.unknown}</dd>
          <dt>{t.online}</dt>
          <dd className={styles.mono}>{online.length}</dd>
          <dt>{t.lastEcho}</dt>
          <dd>{lastEcho === null ? t.noEcho : `#${lastEcho.seq}`}</dd>
        </dl>
        {/* tech.md §12 v12 (T32): echo stays off the WS in prod (§9 v11) too, not just unclickable. */}
        {!import.meta.env.PROD && (
          <Button
            title={t.echo}
            onClick={() => sendEcho({ text: t.echoText, at: serverNow() })}
            variant="sec"
            size="md"
            icon="wifi"
            disabled={connection !== 'open'}
          />
        )}
      </div>
    </Card>
  );
}
