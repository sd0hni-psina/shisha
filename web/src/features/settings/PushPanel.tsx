import { useCallback, useEffect, useState } from 'react';

import { getPushState } from '../../api/endpoints';
import type { PushState } from '../../api/types';
import { dateTime } from '../../domain/countdown';
import { ru } from '../../i18n/ru';
import { permissionState, pushSupport, requestPermission, type PermissionState } from '../../push/permission';
import { readReceipt } from '../../push/receipt';
import { isIos, isStandalone } from '../../push/standalone';
import { currentSubscription } from '../../push/subscribe';
import { enablePush, type PushOutcome } from '../../push/sync';
import { pushApi } from '../../store/session';
import { Badge, Button, Card, type IconName, type Tone } from '../../ui';
import { toServerTime } from '../../ws/clock';
import styles from './PushPanel.module.css';

const t = ru.push;

const PERMISSION: Record<PermissionState, { tone: Tone; icon: IconName }> = {
  granted: { tone: 'green', icon: 'check' },
  denied: { tone: 'red', icon: 'alert' },
  default: { tone: 'neutral', icon: 'clock' },
  unsupported: { tone: 'neutral', icon: 'close' },
};

/** What the panel says after a subscription attempt that did not subscribe. */
const OUTCOME_HINT: Record<Exclude<PushOutcome, 'subscribed'>, string | null> = {
  needs_install: t.installHint,
  unsupported: t.unsupported,
  default: null,
  denied: t.deniedHint,
  no_vapid: t.noVapid,
  failed: ru.errors.internal,
};

type PushInfo = { server: PushState | null; received: number | null };

/** The server side of this device's subscription and the receipt the service worker wrote down. */
async function loadPushInfo(): Promise<PushInfo> {
  const [server, received] = await Promise.all([getPushState().catch(() => null), readReceipt()]);
  return { server, received };
}

type Props = { timeZone: string };

/**
 * The notification block of the profile (tech.md §12 v7): whether this device can get notifications,
 * the permission, the subscription the server holds, and when a push last went out and last arrived
 * here; a gap between the two is a push channel gone quiet. The subscription JSON stays for the manual
 * `api pushtest` (tech.md §14 v3). Every browser API goes through src/push (CLAUDE.md §7).
 */
export function PushPanel({ timeZone }: Props) {
  const support = pushSupport();
  const standalone = isStandalone();
  const ios = isIos();
  const [permission, setPermission] = useState<PermissionState>(permissionState);
  const [hint, setHint] = useState<string | null>(ios && !standalone ? t.installHint : null);
  const [subscription, setSubscription] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [server, setServer] = useState<PushState | null>(null);
  const [received, setReceived] = useState<number | null>(null);

  const available = support.serviceWorker && support.pushManager;

  const show = useCallback((info: PushInfo) => {
    setServer(info.server);
    setReceived(info.received);
  }, []);

  useEffect(() => {
    let alive = true;
    void loadPushInfo().then((info) => {
      if (alive) {
        show(info);
      }
    });
    return () => {
      alive = false;
    };
  }, [show]);

  const when = (ms: number | null) => (ms === null ? t.never : dateTime(ms, timeZone));

  const allow = async () => {
    setBusy(true);
    const result = await requestPermission();
    setBusy(false);
    if (result === 'needs_install') {
      // iOS shows no system prompt outside the installed app; lead to install instead.
      setHint(t.installHint);
      return;
    }
    setPermission(result);
    setHint(result === 'denied' ? t.deniedHint : result === 'unsupported' ? t.unsupported : null);
    if (result === 'granted') {
      // The server binds the subscription to this session; without this an owner who allows here
      // would get no pushes until the next launch.
      void enablePush(pushApi, { prompt: false });
    }
  };

  const subscribe = async () => {
    setBusy(true);
    try {
      const outcome = await enablePush(pushApi, { prompt: false });
      if (outcome !== 'subscribed') {
        setHint(OUTCOME_HINT[outcome]);
        return;
      }
      setHint(null);
      const json = await currentSubscription();
      setSubscription(json === null ? null : JSON.stringify(json, null, 2));
      show(await loadPushInfo());
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (subscription === null || typeof navigator === 'undefined' || navigator.clipboard === undefined) {
      return;
    }
    try {
      await navigator.clipboard.writeText(subscription);
      setCopied(true);
    } catch {
      // Clipboard needs a user gesture and a secure origin; the text stays selectable on screen.
    }
  };

  return (
    <Card>
      <div className={styles.panel}>
        <h2 className={styles.title}>{t.title}</h2>
        <dl className={styles.facts}>
          <dt>{t.api}</dt>
          <dd>
            <Badge title={available ? t.apiOn : t.apiOff} tone={available ? 'green' : 'red'} icon={available ? 'check' : 'alert'} />
          </dd>
          <dt>{t.install}</dt>
          <dd>
            <Badge title={standalone ? t.installed : t.inTab} tone={standalone ? 'green' : 'yellow'} icon={standalone ? 'check' : 'door'} />
          </dd>
          <dt>{t.permission}</dt>
          <dd>
            <Badge title={t.permissions[permission]} tone={PERMISSION[permission].tone} icon={PERMISSION[permission].icon} />
          </dd>
          {server !== null && (
            <>
              <dt>{t.server}</dt>
              <dd>
                <Badge title={server.subscribed ? t.serverOn : t.serverOff} tone={server.subscribed ? 'green' : 'neutral'} icon={server.subscribed ? 'check' : 'close'} />
              </dd>
              <dt>{t.lastSent}</dt>
              <dd className={styles.mono}>{when(server.last_sent_at === null ? null : Date.parse(server.last_sent_at))}</dd>
            </>
          )}
          <dt>{t.lastReceived}</dt>
          <dd className={styles.mono}>{when(received === null ? null : toServerTime(received))}</dd>
        </dl>
        {hint !== null && <p className={styles.hint}>{hint}</p>}
        {permission !== 'granted' ? (
          <Button title={t.allow} onClick={() => void allow()} variant="pri" size="md" icon="check" loading={busy} disabled={permission === 'denied'} />
        ) : (
          <Button title={t.subscribe} onClick={() => void subscribe()} variant="sec" size="md" icon="wifi" loading={busy} />
        )}
        {subscription !== null && (
          <>
            <span className={styles.label}>{t.subscription}</span>
            <pre className={styles.code}>{subscription}</pre>
            <Button title={copied ? t.copied : t.copy} onClick={() => void copy()} variant="ghost" size="sm" icon="copy" />
          </>
        )}
      </div>
    </Card>
  );
}
