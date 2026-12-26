import { useState } from 'react';

import { claimEvent, confirmEvent, startHookah } from '../../api/endpoints';
import { ApiError, errorText, NetworkError } from '../../api/errors';
import { newIdempotencyKey } from '../../api/idempotency';
import type { Hookah } from '../../api/types';
import { ru } from '../../i18n/ru';
import { useHallStore } from '../../store/hall';
import { useNotice, type Notice } from '../hall/notice';

// Pending Idempotency-Keys by object id (tech.md §12 v12, T18): kept outside any component instance,
// so closing the sheet mid-request and reopening it for the same object still finds the key of the
// attempt that may still be running, instead of starting a second one that collides with the first.
const pendingStartKeys = new Map<string, string>();

/**
 * One press of «Запустить кальян» (tech.md §12 v6). Its Idempotency-Key lives through retries after a
 * network error, including one that outlives the sheet it was pressed from, so a start whose answer
 * was lost never becomes a second hookah; it dies with any answer of the server, so the next press on
 * the same object is a new start.
 */
export class StartAttempt {
  constructor(
    private readonly objectId: string,
    private readonly newKey: () => string = newIdempotencyKey,
  ) {}

  async run(offsetSec = 0): Promise<Hookah> {
    let key = pendingStartKeys.get(this.objectId);
    if (key === undefined) {
      key = this.newKey();
      pendingStartKeys.set(this.objectId, key);
    }
    try {
      const hookah = await startHookah(this.objectId, key, { started_offset_sec: offsetSec });
      pendingStartKeys.delete(this.objectId);
      return hookah;
    } catch (err) {
      if (err instanceof ApiError) {
        pendingStartKeys.delete(this.objectId);
      }
      throw err;
    }
  }
}

/** The toast of a failed hookah request: the code's text, or «Нет связи» with a retry. */
export function failureNotice(err: unknown, retry: () => void): Notice {
  if (err instanceof NetworkError) {
    return { message: ru.hookah.offline, tone: 'red', actionTitle: ru.hookah.retry, onAction: retry };
  }
  if (err instanceof ApiError) {
    return { message: errorText(err.code), tone: 'red' };
  }
  return { message: ru.errors.internal, tone: 'red' };
}

export type TaskAction = 'claim' | 'confirm';

/**
 * The toast of a failed «Беру» or «Выполнено». A task closed meanwhile says so on «Беру»: the text of
 * event_not_actionable speaks of confirming.
 */
export function taskFailureNotice(action: TaskAction, err: unknown, retry: () => void): Notice {
  if (action === 'claim' && err instanceof ApiError && err.code === 'event_not_actionable') {
    return { message: ru.hookah.claimGone, tone: 'red' };
  }
  return failureNotice(err, retry);
}

/**
 * «Беру» and «Выполнено» of tech.md §12 v7. A button waits for its own request, the answer reaches the
 * store at once, a failure becomes a toast. busy names the running request as "<action>:<event id>".
 */
export function useTaskActions() {
  const apply = useHallStore((s) => s.applyEventAnswer);
  const show = useNotice((s) => s.show);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (action: TaskAction, eventId: string): Promise<void> => {
    const key = `${action}:${eventId}`;
    setBusy(key);
    try {
      apply(await (action === 'claim' ? claimEvent(eventId) : confirmEvent(eventId)));
    } catch (err) {
      show(taskFailureNotice(action, err, () => void run(action, eventId)));
    } finally {
      setBusy((b) => (b === key ? null : b));
    }
  };

  return {
    busy,
    claim: (eventId: string) => void run('claim', eventId),
    confirm: (eventId: string) => void run('confirm', eventId),
  };
}
