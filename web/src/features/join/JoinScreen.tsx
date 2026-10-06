import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router';

import { ApiError, errorText, NetworkError } from '../../api/errors';
import type { Hall } from '../../api/types';
import { ru } from '../../i18n/ru';
import { enablePush } from '../../push/sync';
import { storeSelectedHall } from '../../store/prefs';
import { pushApi, useSessionStore } from '../../store/session';
import { AppBar, Button, Card, CodeInput, EmptyState, Input, Screen } from '../../ui';
import styles from './JoinScreen.module.css';

const t = ru.join;
const NAME_MAX = 40;

type Step = { kind: 'code' } | { kind: 'name' } | { kind: 'hall'; halls: Hall[]; venue: string };

function fieldsOf(err: ApiError): Record<string, unknown> {
  const fields = err.details?.fields;
  return typeof fields === 'object' && fields !== null ? (fields as Record<string, unknown>) : {};
}

/** Where a failed POST /join sends the master and what it says (tech.md §8 v4). */
function explain(err: unknown): { step: 'code' | 'name'; message: string } {
  if (err instanceof NetworkError) {
    return { step: 'name', message: ru.profile.offline };
  }
  if (!(err instanceof ApiError)) {
    return { step: 'name', message: errorText('internal') };
  }
  switch (err.code) {
    case 'invalid_join_code':
      return { step: 'code', message: errorText('invalid_join_code') };
    case 'rate_limited': {
      const seconds = err.details?.retry_after_sec;
      return { step: 'name', message: typeof seconds === 'number' ? t.rateLimited(seconds) : errorText('rate_limited') };
    }
    case 'forbidden':
      return { step: 'name', message: t.blocked };
    case 'validation_failed': {
      const fields = fieldsOf(err);
      if ('code' in fields) {
        return { step: 'code', message: errorText('invalid_join_code') };
      }
      return { step: 'name', message: fields.display_name === 'taken' ? t.nameTaken : errorText('validation_failed') };
    }
    default:
      return { step: 'name', message: errorText(err.code) };
  }
}

/**
 * /join (tech.md §12 v4): the venue code, the name, then the hall. The hall tap asks for notification
 * permission first, while it still counts as a gesture, and only then talks to the network.
 */
export default function JoinScreen() {
  const navigate = useNavigate();
  const status = useSessionStore((s) => s.status);
  const join = useSessionStore((s) => s.join);
  const [step, setStep] = useState<Step>({ kind: 'code' });
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Logged in already, or the launch found a session: nothing to enter. While busy, the session is
  // this screen's own join, which still has the hall step to show.
  if (status === 'authenticated' && step.kind !== 'hall' && !busy) {
    return <Navigate to="/" replace />;
  }

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const session = await join(code, name.trim());
      setStep({ kind: 'hall', halls: session.halls, venue: session.venue.name });
    } catch (err) {
      const why = explain(err);
      setStep({ kind: why.step });
      setError(why.message);
    } finally {
      setBusy(false);
    }
  };

  const pickHall = async (hall: Hall | null) => {
    setBusy(true);
    // A refusal or a failed subscription does not stop the login: the profile shows the push state.
    await enablePush(pushApi, { prompt: true });
    if (hall !== null) {
      storeSelectedHall(hall.id);
    }
    void navigate('/', { replace: true });
  };

  return (
    <Screen scroll>
      <AppBar title={t.title} subtitle={step.kind === 'hall' ? step.venue : undefined} />
      <div className={styles.body}>
        {step.kind === 'code' && (
          <>
            <h2 className={styles.heading}>{t.codeTitle}</h2>
            <CodeInput length={4} value={code} onChange={setCode} />
            <p className={styles.hint}>{t.codeHint}</p>
            {error !== null && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
            <div className={styles.actions}>
              <Button
                title={t.next}
                onClick={() => {
                  setError(null);
                  setStep({ kind: 'name' });
                }}
                variant="pri"
                size="lg"
                disabled={code.length !== 4}
              />
              <Button title={t.owner} onClick={() => void navigate('/login')} variant="ghost" size="md" />
            </div>
          </>
        )}
        {step.kind === 'name' && (
          <>
            <h2 className={styles.heading}>{t.nameTitle}</h2>
            <Input label={t.nameLabel} value={name} onChange={setName} autoComplete="name" maxLength={NAME_MAX} />
            <p className={styles.hint}>{t.nameHint}</p>
            {error !== null && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
            <div className={styles.actions}>
              <Button title={t.enter} onClick={() => void submit()} variant="pri" size="lg" loading={busy} disabled={name.trim() === ''} />
              <Button
                title={t.back}
                onClick={() => {
                  setError(null);
                  setStep({ kind: 'code' });
                }}
                variant="ghost"
                size="md"
                disabled={busy}
              />
            </div>
          </>
        )}
        {step.kind === 'hall' &&
          (step.halls.length === 0 ? (
            <EmptyState icon="grid" title={t.noHalls} message={t.noHallsMessage} actionTitle={t.toProfile} onAction={() => void pickHall(null)} />
          ) : (
            <>
              <h2 className={styles.heading}>{t.hallTitle}</h2>
              <p className={styles.hint}>{t.hallHint}</p>
              <ul className={styles.halls}>
                {step.halls.map((hall) => (
                  <li key={hall.id}>
                    <Card onClick={busy ? undefined : () => void pickHall(hall)}>
                      <span className={styles.hall}>
                        <span>{hall.name}</span>
                        <span className={styles.size}>{t.hallSize(hall.field_w, hall.field_h)}</span>
                      </span>
                    </Card>
                  </li>
                ))}
              </ul>
            </>
          ))}
      </div>
    </Screen>
  );
}
