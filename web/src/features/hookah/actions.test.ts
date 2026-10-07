import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import hookahFixture from '../../../../contracts/fixtures/hookah.json';
import { setAccessToken } from '../../api/client';
import { ApiError, NetworkError } from '../../api/errors';
import { ru } from '../../i18n/ru';
import { failureNotice, StartAttempt, taskFailureNotice } from './actions';

describe('StartAttempt keeps its Idempotency-Key through network retries only', () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    setAccessToken('token');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    setAccessToken(null);
  });

  const keys = () => fetchMock.mock.calls.map((c) => (c[1]?.headers as Record<string, string>)['Idempotency-Key']);
  let n = 0;
  const attempt = () => new StartAttempt('o1', () => `key-${(n += 1)}`);

  it('retries a lost answer with the same key and forgets it after success', async () => {
    const a = attempt();
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    await expect(a.run()).rejects.toBeInstanceOf(NetworkError);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(hookahFixture.started), { status: 200 }));
    await a.run();
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(hookahFixture.started), { status: 201 }));
    await a.run();
    const [first, second, third] = keys();
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it('starts over with a new key after a server error', async () => {
    const a = attempt();
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 'table_occupied', message: 'x' } }), { status: 409 }));
    await expect(a.run()).rejects.toBeInstanceOf(ApiError);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(hookahFixture.started), { status: 201 }));
    await a.run();
    const [first, second] = keys();
    expect(second).not.toBe(first);
  });
});

describe('failureNotice', () => {
  it('offers a retry when the server was not reached', () => {
    const retry = vi.fn();
    const notice = failureNotice(new NetworkError('x'), retry);
    expect(notice).toMatchObject({ message: ru.hookah.offline, tone: 'red', actionTitle: ru.hookah.retry });
    notice.onAction?.();
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('names the code of a server answer and offers nothing to retry', () => {
    expect(failureNotice(new ApiError(409, 'partition_not_serviceable', 'x', null), vi.fn())).toEqual({ message: ru.errors.partition_not_serviceable, tone: 'red' });
  });
});

describe('taskFailureNotice', () => {
  it('says the task is closed when «Беру» comes too late', () => {
    const late = new ApiError(409, 'event_not_actionable', 'x', null);
    expect(taskFailureNotice('claim', late, vi.fn())).toEqual({ message: ru.hookah.claimGone, tone: 'red' });
    expect(taskFailureNotice('confirm', late, vi.fn())).toEqual({ message: ru.errors.event_not_actionable, tone: 'red' });
  });

  it('offers a retry of either button when the server was not reached', () => {
    const retry = vi.fn();
    taskFailureNotice('confirm', new NetworkError('x'), retry).onAction?.();
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
