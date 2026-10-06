import { useState } from 'react';

import { getVapidKey } from '../../api/endpoints';
import { ru } from '../../i18n/ru';
import { permissionState, pushSupport, requestPermission, type PermissionState } from '../../push/permission';
import { isIos, isStandalone } from '../../push/standalone';
import { PushUnsupportedError, subscribePush } from '../../push/subscribe';
import { enablePush } from '../../push/sync';
import { pushApi } from '../../store/session';
import { Badge, Button, Card, type IconName, type Tone } from '../../ui';
import styles from './PushPanel.module.css';

const t = ru.push;

const PERMISSION: Record<PermissionState, { tone: Tone; icon: IconName }> = {
  granted: { tone: 'green', icon: 'check' },
  denied: { tone: 'red', icon: 'alert' },
  default: { tone: 'neutral', icon: 'clock' },
  unsupported: { tone: 'neutral', icon: 'close' },
};

/**
 * Push diagnostics of slice 0: whether this device can get notifications at all, the permission
 * request, and a subscription to paste into `api pushtest` for the manual test push (tech.md §14 v3).
 * Every browser API goes through src/push (CLAUDE.md §7).
 */
export function PushPanel() {
  const support = pushSupport();
  const standalone = isStandalone();
  const ios = isIos();
  const [permission, setPermission] = useState<PermissionState>(permissionState);
  const [hint, setHint] = useState<string | null>(ios && !standalone ? t.installHint : null);
  const [subscription, setSubscription] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const available = support.serviceWorker && support.pushManager;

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
      const { public_key } = await getVapidKey();
      if (public_key === '') {
        setHint(t.noVapid);
        return;
      }
      setSubscription(JSON.stringify(await subscribePush(public_key), null, 2));
      setHint(null);
    } catch (err) {
      setHint(err instanceof PushUnsupportedError ? t.unsupported : ru.errors.internal);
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
