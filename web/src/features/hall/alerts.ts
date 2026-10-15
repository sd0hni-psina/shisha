import { useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router';

import type { Hookah } from '../../api/types';
import { hallTasks } from '../../domain/tasks';
import { ru } from '../../i18n/ru';
import { closeNotifications, isPageVisible, onPushMessage } from '../../push/notifications';
import { resolveDeepLink, type PushPayload } from '../../push/payload';
import { setBadge } from '../../push/registration';
import { taskSound } from '../../push/sound';
import { vibrateForBanner } from '../../push/vibration';
import { useHallStore } from '../../store/hall';
import { selectDueAlert, selectHall, selectHallId, selectHookahs, selectObjects } from '../../store/selectors';
import { useServerSecond } from '../../ui';
import { serverNow } from '../../ws/clock';
import { objectName } from './format';
import { useNotice, type Notice } from './notice';

// The open app's half of tech.md §10 v7: a banner with a sound for a new task, the task count on the app
// icon, and notifications of tasks another master already settled taken off the screen.

/** One banner per task within this window: service.due and the first push of the task arrive together. */
export const BANNER_WINDOW_MS = 30_000;

export class BannerGate {
  private readonly shown = new Map<string, number>();

  /** True when the task gets a banner now; repeats of push_repeat_sec land outside the window. */
  admit(eventId: string, nowMs: number): boolean {
    const last = this.shown.get(eventId);
    if (last !== undefined && nowMs - last < BANNER_WINDOW_MS) {
      return false;
    }
    this.shown.set(eventId, nowMs);
    return true;
  }
}

/** The banner of a task: «Стол 15 · Стряхните угли», red for the end of a hookah, with a way to it. */
export function taskNotice(object: string, title: string, expire: boolean, open: () => void): Notice {
  return { message: ru.hall.alert(object, title), tone: expire ? 'red' : 'yellow', actionTitle: ru.hall.alertOpen, onAction: open, sticky: true };
}

/**
 * Folds a second task into the banner already on screen instead of a toast of its own (tech.md §10
 * v12, P6): the banner keeps its first message and grows a running «· ещё N» of the rest, until
 * reset() runs because the master tapped it away or it fell to a notice that was never ours.
 */
export class BannerStack {
  private base: string | null = null;
  private count = 0;

  next(message: string): string {
    if (this.base === null) {
      this.base = message;
      return message;
    }
    this.count += 1;
    return ru.hall.alertMore(this.base, this.count);
  }

  reset(): void {
    this.base = null;
    this.count = 0;
  }
}

/** The path inside the app a push leads to; anything off the app's origin leads to its root. */
export function pushPath(payload: PushPayload, origin: string): string {
  const url = new URL(resolveDeepLink(payload.data.deep_link, origin));
  return url.pathname + url.search;
}

/** Whether a notification still stands for a task of the hall: its hookah lives and the event is open. */
export function stillOpen(hookahs: Hookah[], hookahId: string, eventId: string): boolean {
  const e = hookahs.find((h) => h.id === hookahId)?.events.find((x) => x.id === eventId);
  return e !== undefined && (e.state === 'due' || e.state === 'pending');
}

/**
 * Raises banners and keeps the badge and the notifications of the active hall in step with its
 * store. Mounted once at the app root (tech.md §10 v12, T9), not inside the hall route: a push or a
 * service.due of the hall the socket is subscribed to (tech.md §9 v12, T26) must raise its banner on
 * the profile, the plan, staff or the layout editor too, not only while the map itself is on screen.
 */
export function useHallAlerts(): void {
  const navigate = useNavigate();
  const show = useNotice((s) => s.show);
  const dueAlert = useHallStore(selectDueAlert);
  const hall = useHallStore(selectHall);
  const hallId = useHallStore(selectHallId);
  const objects = useHallStore(selectObjects);
  const hookahs = useHallStore(selectHookahs);
  const now = useServerSecond();
  const gate = useRef(new BannerGate());
  const loaded = hall !== null && hall.id === hallId;

  useEffect(() => taskSound().arm(), []);

  // tech.md §10 v12 (P6): a second task while the first's banner is still up folds into it instead of
  // a toast of its own. Reset once the notice is no longer this sticky banner, by any path: the master
  // tapped it away, or something else (an action toast from the sheet) took its slot.
  const stack = useRef(new BannerStack());
  useEffect(
    () =>
      useNotice.subscribe((s) => {
        if (s.notice?.sticky !== true) {
          stack.current.reset();
        }
      }),
    [],
  );

  const raise = useRef((eventId: string, notice: Notice) => {
    if (isPageVisible() && gate.current.admit(eventId, serverNow())) {
      show({ ...notice, message: stack.current.next(notice.message) });
      taskSound().play();
      vibrateForBanner();
    }
  });

  useEffect(() => {
    if (dueAlert === null || hallId === null) {
      return;
    }
    const object = objects.find((o) => o.id === dueAlert.objectId);
    const name = object === undefined ? '' : objectName(object);
    const title = dueAlert.title !== '' ? dueAlert.title : ru.hookah.expiredTask;
    raise.current(
      dueAlert.eventId,
      taskNotice(name, title, dueAlert.kind === 'expire', () => void navigate(`/hall/${hallId}/object/${dueAlert.objectId}`)),
    );
    // Only a new service.due raises a banner; a renamed object must not raise it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dueAlert]);

  useEffect(
    () =>
      onPushMessage((payload) => {
        raise.current(
          payload.data.event_id,
          taskNotice(payload.title, payload.body, payload.data.kind === 'expire', () => void navigate(pushPath(payload, window.location.origin))),
        );
      }),
    [navigate],
  );

  const count = useMemo(() => (loaded ? hallTasks(objects, hookahs, now).length : null), [loaded, objects, hookahs, now]);
  useEffect(() => {
    if (count !== null) {
      void setBadge(count);
    }
  }, [count]);

  useEffect(() => {
    if (loaded && hallId !== null) {
      void closeNotifications((d) => d.hall_id === hallId && !stillOpen(hookahs, d.hookah_id, d.event_id));
    }
  }, [loaded, hallId, hookahs]);
}
