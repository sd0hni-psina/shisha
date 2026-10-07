import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { getStaff, patchStaff, rotateCode } from '../../api/endpoints';
import { ApiError, errorText, NetworkError } from '../../api/errors';
import type { Staff, StaffPatch } from '../../api/types';
import { ru } from '../../i18n/ru';
import { useMeStore } from '../../store/me';
import { AppBar, Badge, Button, Card, ConfirmDialog, EmptyState, IconButton, Screen, SegmentedControl, Spinner, Toast, type Tone } from '../../ui';
import { OfflineBanner } from '../offline/OfflineBanner';
import { useBrowserOffline } from '../offline/offline';
import { staffActions } from './rules';
import styles from './StaffScreen.module.css';

const t = ru.staff;
const TOAST_MS = 4000;
const ACTION_TOAST_MS = 8000;

type Load = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; staff: Staff[] };
type Notice = { message: string; tone: Tone; actionTitle?: string; onAction?: () => void };
type ManagedRole = 'master' | 'admin';

function failureText(err: unknown): string {
  if (err instanceof ApiError) {
    return errorText(err.code);
  }
  return err instanceof NetworkError ? t.offline : errorText('internal');
}

/**
 * /settings/staff (tech.md §12 v8): the venue code with its rotation for the owner, every member with
 * the role and block actions the rules of §7 v8 allow, and nothing else.
 */
export default function StaffScreen() {
  const navigate = useNavigate();
  const meStatus = useMeStore((s) => s.status);
  const me = useMeStore((s) => s.me);
  const loadMe = useMeStore((s) => s.load);
  const setJoinCode = useMeStore((s) => s.setJoinCode);
  const offline = useBrowserOffline();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [blocking, setBlocking] = useState<Staff | null>(null);
  const [rotating, setRotating] = useState(false);

  useEffect(() => {
    if (meStatus === 'idle') {
      void loadMe();
    }
  }, [meStatus, loadMe]);

  const managesStaff = me?.staff.role === 'owner' || me?.staff.role === 'admin';
  useEffect(() => {
    if (!managesStaff) {
      return undefined;
    }
    const abort = new AbortController();
    getStaff(abort.signal).then(
      (staff) => setLoad({ status: 'ready', staff }),
      (error: unknown) => {
        if (!abort.signal.aborted) {
          setLoad({ status: 'error', error });
        }
      },
    );
    return () => abort.abort();
  }, [managesStaff, attempt]);

  useEffect(() => {
    if (notice === null) {
      return undefined;
    }
    const timer = setTimeout(() => setNotice(null), notice.onAction === undefined ? TOAST_MS : ACTION_TOAST_MS);
    return () => clearTimeout(timer);
  }, [notice]);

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
  if (!managesStaff) {
    return (
      <Screen>
        <AppBar title={t.title} left={back} />
        <EmptyState icon="alert" title={t.forbidden.title} message={t.forbidden.message} actionTitle={t.forbidden.action} onAction={() => void navigate('/settings/profile')} />
      </Screen>
    );
  }

  const fail = (err: unknown, retry: () => void) =>
    setNotice(err instanceof ApiError ? { message: errorText(err.code), tone: 'red' } : { message: t.offline, tone: 'red', actionTitle: t.retry, onAction: retry });

  const patch = async (member: Staff, body: StaffPatch, done: (m: Staff) => string) => {
    setBusy(member.id);
    try {
      const answer = await patchStaff(member.id, body);
      setLoad((l) => (l.status === 'ready' ? { status: 'ready', staff: l.staff.map((s) => (s.id === answer.id ? answer : s)) } : l));
      setNotice({ message: done(answer), tone: 'green' });
    } catch (err) {
      fail(err, () => void patch(member, body, done));
    } finally {
      setBusy(null);
    }
  };

  const rotate = async () => {
    setRotating(true);
    try {
      const { join_code } = await rotateCode();
      setJoinCode(join_code);
      setNotice({ message: t.rotated(join_code), tone: 'green' });
    } catch (err) {
      fail(err, () => void rotate());
    } finally {
      setRotating(false);
    }
  };

  return (
    <Screen scroll>
      <AppBar title={t.title} subtitle={me.venue.name} left={back} />
      <OfflineBanner show={offline} />
      <div className={styles.body}>
        <Card>
          <section className={styles.section}>
            <h2 className={styles.heading}>{t.code}</h2>
            <span className={styles.code}>{me.venue.join_code}</span>
            <p className={styles.hint}>{t.codeHint}</p>
            {me.staff.role === 'owner' && <CodeRotation busy={rotating} disabled={offline} onRotate={() => void rotate()} />}
          </section>
        </Card>
        {load.status === 'loading' && (
          <div className={styles.center}>
            <Spinner size={32} />
          </div>
        )}
        {load.status === 'error' && (
          <EmptyState
            icon="alert"
            title={t.errorTitle}
            message={failureText(load.error)}
            actionTitle={t.retry}
            onAction={() => {
              setLoad({ status: 'loading' });
              setAttempt((n) => n + 1);
            }}
          />
        )}
        {load.status === 'ready' &&
          load.staff.map((member) => {
            const can = staffActions(me.staff, member);
            const locked = offline || busy !== null;
            return (
              <Card key={member.id}>
                <div className={styles.member}>
                  <div className={styles.memberHead}>
                    <span className={styles.name}>{member.display_name}</span>
                    <div className={styles.badges}>
                      <Badge title={ru.profile.roles[member.role]} tone={member.role === 'master' ? 'neutral' : 'accent'} />
                      {member.id === me.staff.id && <Badge title={t.you} tone="neutral" icon="user" />}
                      {member.blocked && <Badge title={t.blocked} tone="red" icon="alert" />}
                    </div>
                  </div>
                  {(can.role || can.block) && (
                    <div className={styles.actions}>
                      {can.role && (
                        <SegmentedControl<ManagedRole>
                          options={[
                            { value: 'master', label: t.roles.master },
                            { value: 'admin', label: t.roles.admin },
                          ]}
                          value={member.role === 'admin' ? 'admin' : 'master'}
                          onChange={(role) => {
                            if (!locked && role !== member.role) {
                              void patch(member, { role }, (m) => t.roleDone(m.display_name, t.roles[role]));
                            }
                          }}
                        />
                      )}
                      {can.block &&
                        (member.blocked ? (
                          <Button
                            title={t.unblock}
                            onClick={() => void patch(member, { blocked: false }, (m) => t.unblockedDone(m.display_name))}
                            variant="sec"
                            size="sm"
                            loading={busy === member.id}
                            disabled={locked}
                          />
                        ) : (
                          <Button title={t.block} onClick={() => setBlocking(member)} variant="gdan" size="sm" icon="stop" loading={busy === member.id} disabled={locked} />
                        ))}
                    </div>
                  )}
                </div>
              </Card>
            );
          })}
      </div>
      {notice !== null && (
        <div className={styles.toast}>
          <Toast message={notice.message} tone={notice.tone} actionTitle={notice.actionTitle} onAction={notice.onAction === undefined ? undefined : () => (setNotice(null), notice.onAction?.())} />
        </div>
      )}
      <ConfirmDialog
        open={blocking !== null}
        title={t.blockTitle}
        message={blocking === null ? '' : t.blockMessage(blocking.display_name)}
        confirmTitle={t.blockConfirm}
        onConfirm={() => {
          const member = blocking;
          setBlocking(null);
          if (member !== null) {
            void patch(member, { blocked: true }, (m) => t.blockedDone(m.display_name));
          }
        }}
        onCancel={() => setBlocking(null)}
        destructive
      />
    </Screen>
  );
}

/** «Сменить код» with its confirmation: the old code stops working at once (tech.md §7 v4). */
function CodeRotation({ busy, disabled, onRotate }: { busy: boolean; disabled: boolean; onRotate: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Button title={t.rotate} onClick={() => setAsking(true)} variant="sec" size="md" icon="undo" loading={busy} disabled={disabled} />
      <ConfirmDialog
        open={asking}
        title={t.rotateTitle}
        message={t.rotateMessage}
        confirmTitle={t.rotateConfirm}
        onConfirm={() => {
          setAsking(false);
          onRotate();
        }}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}
