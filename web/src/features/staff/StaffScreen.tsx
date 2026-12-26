import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';

import { confirmStaff, forceEndShift, getStaff, getStaffSessions, mergeStaff, patchStaff, revokeStaffSessions, rotateCode } from '../../api/endpoints';
import { ApiError, errorText, NetworkError } from '../../api/errors';
import type { Staff, StaffPatch, StaffSession } from '../../api/types';
import { clockTime, timeThenDate } from '../../domain/countdown';
import { ru } from '../../i18n/ru';
import { useMeStore } from '../../store/me';
import { AppBar, Badge, Button, Card, ConfirmDialog, EmptyState, IconButton, Input, Screen, SegmentedControl, Sheet, Spinner, Toast, type Tone } from '../../ui';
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
type SessionsLoad = { status: 'loading' } | { status: 'error' } | { status: 'ready'; sessions: StaffSession[] };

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
  const [changingRole, setChangingRole] = useState<{ member: Staff; role: ManagedRole } | null>(null);
  const [blocking, setBlocking] = useState<Staff | null>(null);
  const [rotating, setRotating] = useState(false);
  const [renaming, setRenaming] = useState<Staff | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [merging, setMerging] = useState<Staff | null>(null);
  const [mergeTarget, setMergeTarget] = useState<{ from: Staff; into: Staff } | null>(null);
  const [sessionsFor, setSessionsFor] = useState<Staff | null>(null);
  const [sessionsLoad, setSessionsLoad] = useState<SessionsLoad>({ status: 'loading' });
  const [endingSessions, setEndingSessions] = useState(false);
  const [closingShift, setClosingShift] = useState<Staff | null>(null);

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

  // The devices sheet reloads its sessions each time it opens for a member (tech.md §12 v13, T6);
  // the opener sets sessionsLoad back to loading, so this effect only ever settles it.
  useEffect(() => {
    if (sessionsFor === null) {
      return undefined;
    }
    const abort = new AbortController();
    getStaffSessions(sessionsFor.id, abort.signal).then(
      (sessions) => setSessionsLoad({ status: 'ready', sessions }),
      () => {
        if (!abort.signal.aborted) {
          setSessionsLoad({ status: 'error' });
        }
      },
    );
    return () => abort.abort();
  }, [sessionsFor]);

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

  const confirmMember = async (member: Staff) => {
    setBusy(member.id);
    try {
      const answer = await confirmStaff(member.id);
      setLoad((l) => (l.status === 'ready' ? { status: 'ready', staff: l.staff.map((s) => (s.id === answer.id ? answer : s)) } : l));
      setNotice({ message: t.confirmedDone(answer.display_name), tone: 'green' });
    } catch (err) {
      fail(err, () => void confirmMember(member));
    } finally {
      setBusy(null);
    }
  };

  // The survivor comes back from the server; the merged-away record only gains merged_into locally,
  // since the contract answers with into, not with the staff_id the request named (tech.md §8 v13).
  const merge = async (from: Staff, into: Staff) => {
    setBusy(from.id);
    try {
      const survivor = await mergeStaff(from.id, { into_staff_id: into.id });
      setLoad((l) =>
        l.status === 'ready'
          ? {
              status: 'ready',
              staff: l.staff.map((s) => {
                if (s.id === survivor.id) {
                  return survivor;
                }
                if (s.id === from.id) {
                  // The merge also blocks the record and closes its shift (tech.md §7 v13, P10).
                  return { ...s, merged_into: survivor.id, merged_into_name: survivor.display_name, blocked: true, on_shift: false, shift_started_at: null };
                }
                return s;
              }),
            }
          : l,
      );
      setNotice({ message: t.mergedDone(from.display_name, survivor.display_name), tone: 'green' });
    } catch (err) {
      fail(err, () => void merge(from, into));
    } finally {
      setBusy(null);
    }
  };

  const endSessions = async (member: Staff) => {
    setBusy(member.id);
    try {
      await revokeStaffSessions(member.id);
      setNotice({ message: t.endSessionsDone(member.display_name), tone: 'green' });
      setSessionsFor(null);
    } catch (err) {
      fail(err, () => void endSessions(member));
    } finally {
      setBusy(null);
    }
  };

  const closeShift = async (member: Staff) => {
    setBusy(member.id);
    try {
      await forceEndShift(member.id);
      setLoad((l) =>
        l.status === 'ready'
          ? { status: 'ready', staff: l.staff.map((s) => (s.id === member.id ? { ...s, on_shift: false, shift_started_at: null } : s)) }
          : l,
      );
      setNotice({ message: t.endShiftDone(member.display_name), tone: 'green' });
    } catch (err) {
      fail(err, () => void closeShift(member));
    } finally {
      setBusy(null);
    }
  };

  const pending = load.status === 'ready' ? load.staff.filter((m) => m.role === 'master' && !m.confirmed && m.merged_into === null) : [];
  const locked = offline || busy !== null;
  const otherMasters =
    load.status === 'ready' && merging !== null ? load.staff.filter((s) => s.role === 'master' && s.merged_into === null && s.id !== merging.id) : [];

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
        {pending.length > 0 && (
          <Card>
            <section className={styles.section}>
              <h2 className={styles.heading}>{t.pendingTitle}</h2>
              {pending.map((member) => (
                <div key={member.id} className={styles.memberHead}>
                  <span className={styles.name}>{member.display_name}</span>
                  <Button title={t.confirm} onClick={() => void confirmMember(member)} variant="sec" size="sm" loading={busy === member.id} disabled={locked} />
                </div>
              ))}
            </section>
          </Card>
        )}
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
            const merged = member.merged_into !== null;
            const can = merged ? { role: false, block: false } : staffActions(me.staff, member);
            // Merge is open to every master not already merged away; it needs no self-check, since an
            // owner or admin is never the master a merge would offer (tech.md §7 v13, P10).
            const canMerge = !merged && member.role === 'master';
            return (
              <Card key={member.id}>
                <div className={styles.member}>
                  <div className={styles.memberHead}>
                    <span className={styles.name}>{member.display_name}</span>
                    <div className={styles.badges}>
                      {merged ? (
                        <Badge title={t.mergedWith(member.merged_into_name ?? '')} tone="neutral" />
                      ) : (
                        <Badge title={ru.profile.roles[member.role]} tone={member.role === 'master' ? 'neutral' : 'accent'} />
                      )}
                      {member.id === me.staff.id && <Badge title={t.you} tone="neutral" icon="user" />}
                      {member.shift_started_at !== null && (
                        <Badge title={t.onShift(clockTime(Date.parse(member.shift_started_at), me.venue.timezone))} tone="green" icon="check" />
                      )}
                      {member.blocked && <Badge title={t.blocked} tone="red" icon="alert" />}
                    </div>
                    {!merged && can.block && (
                      <IconButton
                        icon="edit"
                        ariaLabel={t.rename}
                        onClick={() => {
                          setRenameDraft(member.display_name);
                          setRenaming(member);
                        }}
                        disabled={locked}
                      />
                    )}
                  </div>
                  {!merged && (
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
                              setChangingRole({ member, role });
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
                      {/* One's own shift ends in the hall bar (tech.md §12 v14). */}
                      {member.on_shift && member.id !== me.staff.id && (
                        <Button title={t.endShift} onClick={() => setClosingShift(member)} variant="sec" size="sm" loading={busy === member.id} disabled={locked} />
                      )}
                      {canMerge && <Button title={t.merge} onClick={() => setMerging(member)} variant="sec" size="sm" disabled={locked} />}
                      <Button
                        title={t.devices}
                        onClick={() => {
                          setSessionsLoad({ status: 'loading' });
                          setSessionsFor(member);
                        }}
                        variant="sec"
                        size="sm"
                        disabled={locked}
                      />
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
        open={changingRole !== null}
        title={t.roleTitles[changingRole?.role ?? 'master']}
        message={changingRole === null ? '' : t.roleMessages[changingRole.role](changingRole.member.display_name)}
        confirmTitle={t.roleConfirm}
        onConfirm={() => {
          const change = changingRole;
          setChangingRole(null);
          if (change !== null) {
            void patch(change.member, { role: change.role }, (m) => t.roleDone(m.display_name, t.roles[change.role]));
          }
        }}
        onCancel={() => setChangingRole(null)}
      />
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
      <ConfirmDialog
        open={closingShift !== null}
        title={t.endShiftTitle}
        message={closingShift === null ? '' : t.endShiftMessage(closingShift.display_name)}
        confirmTitle={t.endShiftConfirm}
        onConfirm={() => {
          const member = closingShift;
          setClosingShift(null);
          if (member !== null) {
            void closeShift(member);
          }
        }}
        onCancel={() => setClosingShift(null)}
      />
      <Sheet open={renaming !== null} onClose={() => setRenaming(null)} title={t.renameTitle}>
        <div className={styles.stack}>
          <Input label={t.renameLabel} value={renameDraft} onChange={setRenameDraft} maxLength={40} autoComplete="name" />
          <Button
            title={t.save}
            onClick={() => {
              const member = renaming;
              const name = renameDraft.trim();
              setRenaming(null);
              if (member !== null && name !== '') {
                void patch(member, { display_name: name }, (m) => t.renameDone(m.display_name));
              }
            }}
            variant="pri"
            size="md"
            disabled={renameDraft.trim() === ''}
          />
        </div>
      </Sheet>
      <Sheet open={merging !== null} onClose={() => setMerging(null)} title={t.mergeTitle}>
        <div className={styles.stack}>
          <p className={styles.hint}>{t.mergeHint}</p>
          {otherMasters.length === 0 ? (
            <p className={styles.hint}>{t.mergeNone}</p>
          ) : (
            otherMasters.map((master) => (
              <Card
                key={master.id}
                onClick={() => {
                  const from = merging;
                  setMerging(null);
                  if (from !== null) {
                    setMergeTarget({ from, into: master });
                  }
                }}
              >
                <span className={styles.name}>{master.display_name}</span>
              </Card>
            ))
          )}
        </div>
      </Sheet>
      <ConfirmDialog
        open={mergeTarget !== null}
        title={t.mergeConfirmTitle}
        message={mergeTarget === null ? '' : t.mergeConfirmMessage(mergeTarget.from.display_name, mergeTarget.into.display_name)}
        confirmTitle={t.mergeConfirm}
        onConfirm={() => {
          const target = mergeTarget;
          setMergeTarget(null);
          if (target !== null) {
            void merge(target.from, target.into);
          }
        }}
        onCancel={() => setMergeTarget(null)}
        destructive
      />
      <Sheet open={sessionsFor !== null} onClose={() => setSessionsFor(null)} title={t.devicesTitle}>
        <div className={styles.stack}>
          {sessionsLoad.status === 'loading' && (
            <div className={styles.center}>
              <Spinner size={32} />
            </div>
          )}
          {sessionsLoad.status === 'error' && <p className={styles.hint}>{t.devicesError}</p>}
          {sessionsLoad.status === 'ready' && sessionsLoad.sessions.length === 0 && <p className={styles.hint}>{t.noSessions}</p>}
          {sessionsLoad.status === 'ready' && sessionsLoad.sessions.length > 0 && (
            <>
              {sessionsLoad.sessions.map((session) => (
                <Card key={session.id}>
                  <div className={styles.session}>
                    <span className={styles.name}>{session.user_agent ?? t.unknownDevice}</span>
                    <span className={styles.hint}>{t.lastSeen(timeThenDate(Date.parse(session.last_seen_at), me.venue.timezone))}</span>
                  </div>
                </Card>
              ))}
              <Button title={t.endSessions} onClick={() => setEndingSessions(true)} variant="gdan" size="sm" disabled={locked} />
            </>
          )}
        </div>
      </Sheet>
      <ConfirmDialog
        open={endingSessions}
        title={t.endSessionsTitle}
        message={sessionsFor === null ? '' : t.endSessionsMessage(sessionsFor.display_name)}
        confirmTitle={t.endSessionsConfirm}
        onConfirm={() => {
          const member = sessionsFor;
          setEndingSessions(false);
          if (member !== null) {
            void endSessions(member);
          }
        }}
        onCancel={() => setEndingSessions(false)}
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
