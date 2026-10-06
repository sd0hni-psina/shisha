import { startHookah } from '../../api/endpoints';
import { ApiError, errorText, NetworkError } from '../../api/errors';
import { newIdempotencyKey } from '../../api/idempotency';
import type { Hookah } from '../../api/types';
import { ru } from '../../i18n/ru';
import type { Notice } from '../hall/notice';

/**
 * One press of «Запустить кальян» (tech.md §12 v6). Its Idempotency-Key lives through retries after a
 * network error, so a start whose answer was lost never becomes a second hookah, and dies with any answer
 * of the server, so the next press is a new start.
 */
export class StartAttempt {
  private key: string | null = null;

  constructor(
    private readonly objectId: string,
    private readonly newKey: () => string = newIdempotencyKey,
  ) {}

  async run(): Promise<Hookah> {
    this.key ??= this.newKey();
    try {
      const hookah = await startHookah(this.objectId, this.key);
      this.key = null;
      return hookah;
    } catch (err) {
      if (err instanceof ApiError) {
        this.key = null;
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
