import { describe, expect, it, vi } from 'vitest';

import pushFixture from '../../../../contracts/fixtures/push.json';
import type { Hookah, ServiceEvent } from '../../api/types';
import { ru } from '../../i18n/ru';
import type { PushPayload } from '../../push/payload';
import { BANNER_WINDOW_MS, BannerGate, BannerStack, pushPath, stillOpen, taskNotice } from './alerts';

const payload = (pushFixture as { payload: PushPayload }).payload;

describe('BannerGate', () => {
  it('shows one banner per task in 30 seconds and another for a later repeat', () => {
    const gate = new BannerGate();
    expect(gate.admit('e1', 0)).toBe(true);
    expect(gate.admit('e1', 5_000)).toBe(false);
    expect(gate.admit('e2', 5_000)).toBe(true);
    expect(gate.admit('e1', BANNER_WINDOW_MS - 1)).toBe(false);
    expect(gate.admit('e1', 120_000)).toBe(true);
  });
});

describe('taskNotice', () => {
  it('names the object and the task, red for the end of a hookah, with a way to it', () => {
    const open = vi.fn();
    const n = taskNotice('Стол 15', 'Стряхните угли', false, open);
    expect(n).toMatchObject({ message: 'Стол 15 · Стряхните угли', tone: 'yellow', actionTitle: ru.hall.alertOpen, sticky: true });
    n.onAction?.();
    expect(open).toHaveBeenCalledTimes(1);
    expect(taskNotice('Барное место Б1', 'Кальян отработал ресурс', true, open).tone).toBe('red');
  });
});

describe('BannerStack', () => {
  it('shows the first message as is', () => {
    const stack = new BannerStack();
    expect(stack.next('Стол 15 · Стряхните угли')).toBe('Стол 15 · Стряхните угли');
  });

  it('folds every later message into a running count on the first', () => {
    const stack = new BannerStack();
    stack.next('Стол 15 · Стряхните угли');
    expect(stack.next('Стол 3 · Смена угля')).toBe(ru.hall.alertMore('Стол 15 · Стряхните угли', 1));
    expect(stack.next('Б1 · Кальян отработал ресурс')).toBe(ru.hall.alertMore('Стол 15 · Стряхните угли', 2));
  });

  it('starts a fresh banner after reset', () => {
    const stack = new BannerStack();
    stack.next('Стол 15 · Стряхните угли');
    stack.next('Стол 3 · Смена угля');
    stack.reset();
    expect(stack.next('Стол 7 · Стряхните угли')).toBe('Стол 7 · Стряхните угли');
  });
});

describe('pushPath', () => {
  it('leads to the object of the push inside the app', () => {
    expect(pushPath(payload, 'https://timer.example.kz')).toBe(payload.data.deep_link);
  });

  it('never leaves the app', () => {
    const away = { ...payload, data: { ...payload.data, deep_link: '//evil.example/x' } };
    expect(pushPath(away, 'https://timer.example.kz')).toBe('/');
  });
});

describe('stillOpen', () => {
  const ev = (id: string, state: ServiceEvent['state']) => ({ id, state }) as ServiceEvent;
  const h = { id: 'k', events: [ev('due', 'due'), ev('soon', 'pending'), ev('done', 'confirmed'), ev('late', 'missed')] } as Hookah;

  it('keeps notifications of open tasks and drops settled ones and those of gone hookahs', () => {
    expect(['due', 'soon', 'done', 'late', 'unknown'].map((id) => stillOpen([h], 'k', id))).toEqual([true, true, false, false, false]);
    expect(stillOpen([], 'k', 'due')).toBe(false);
  });
});
