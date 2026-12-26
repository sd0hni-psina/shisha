import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import hookahFixture from '../../../../contracts/fixtures/hookah.json';
import type { Hall, HallObject, Hookah, Me } from '../../api/types';
import { ru } from '../../i18n/ru';
import { useHallStore } from '../../store/hall';
import { useMeStore } from '../../store/me';
import { ObjectSheet } from './ObjectSheet';

const t = ru.hookah;

const startHookah = vi.hoisted(() => vi.fn<(id: string, key: string, body?: { started_offset_sec?: number }) => Promise<Hookah>>());
const finishHookah = vi.hoisted(() => vi.fn());
const transferHookah = vi.hoisted(() => vi.fn());
const getHallState = vi.hoisted(() => vi.fn());
const claimEvent = vi.hoisted(() => vi.fn());
const confirmEvent = vi.hoisted(() => vi.fn());
vi.mock('../../api/endpoints', () => ({ startHookah, finishHookah, transferHookah, getHallState, claimEvent, confirmEvent }));

const hall: Hall = { id: 'h1', venue_id: 'v', name: 'Зал у окна', field_w: 160, field_h: 100, sort_order: 0 };
const object: HallObject = { id: 'o1', hall_id: 'h1', kind: 'table', label: '15', shape: 'rect', x: 0, y: 0, w: 8, h: 6, rotation: 0, seats: 4 };

function signIn(confirmed: boolean) {
  const me: Me = {
    staff: {
      id: 's1', venue_id: 'v', display_name: 'Ерлан', role: 'master', theme: 'dark', blocked: false,
      confirmed, merged_into: null, merged_into_name: null, on_shift: false, shift_started_at: null,
    },
    venue: { id: 'v', name: 'Кальянная', join_code: '4815', timezone: 'Asia/Atyrau' },
    halls: [hall],
  };
  useMeStore.setState({ status: 'ready', me, error: null });
}

function setFree() {
  useHallStore.setState({
    state: {
      server_time: '2026-09-23T18:00:00Z',
      hall,
      plan: { version: 1, steps: [], warn_before_sec: 60, grace_sec: 120, missed_after_sec: 600, escalate_after_sec: 180, push_repeat_sec: 120, push_max_attempts: 3 },
      objects: [object],
      hookahs: [],
      staff_online: [],
    },
  });
}

function renderSheet() {
  render(<ObjectSheet hallId="h1" objectId="o1" onClose={() => undefined} />);
}

beforeEach(() => {
  setFree();
  signIn(true);
  startHookah.mockResolvedValue((hookahFixture as { started: Hookah }).started);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// tech.md §12 v13, P8: the free-object sheet offers a backdated start, "Сейчас" by default.
describe('ObjectSheet backdated start', () => {
  it('defaults to «Сейчас» and starts with no offset', async () => {
    renderSheet();
    expect(screen.getByRole('radio', { name: t.startOffset.now }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: t.start }));
    await vi.waitFor(() => expect(startHookah).toHaveBeenCalled());
    expect(startHookah).toHaveBeenCalledWith('o1', expect.any(String), { started_offset_sec: 0 });
  });

  it('sends the picked offset once «2 мин назад» is chosen', async () => {
    renderSheet();
    fireEvent.click(screen.getByRole('radio', { name: t.startOffset.back2 }));
    fireEvent.click(screen.getByRole('button', { name: t.start }));
    await vi.waitFor(() => expect(startHookah).toHaveBeenCalled());
    expect(startHookah).toHaveBeenCalledWith('o1', expect.any(String), { started_offset_sec: 120 });
  });

  it('offers all three options', () => {
    renderSheet();
    expect(screen.getByRole('radio', { name: t.startOffset.now })).toBeTruthy();
    expect(screen.getByRole('radio', { name: t.startOffset.back2 })).toBeTruthy();
    expect(screen.getByRole('radio', { name: t.startOffset.back5 })).toBeTruthy();
  });
});

// tech.md §12 v13, P10: the hall still reads and updates by WS, but nothing here can be tapped.
describe('ObjectSheet hides actions from an unconfirmed master', () => {
  it('hides the backdate picker and the start button on a free object', () => {
    signIn(false);
    renderSheet();
    expect(screen.getByText(ru.ui.status.free)).toBeTruthy();
    expect(screen.queryByRole('button', { name: t.start })).toBeNull();
    expect(screen.queryByRole('radio', { name: t.startOffset.now })).toBeNull();
  });

  it('hides transfer, finish and «Беру» on a live hookah, keeps the sheet readable', () => {
    signIn(false);
    const live: Hookah = { ...(hookahFixture as { started: Hookah }).started, object_id: 'o1' };
    useHallStore.setState((s) => ({ state: s.state === null ? null : { ...s.state, hookahs: [live] } }));
    renderSheet();
    expect(screen.queryByRole('button', { name: t.transfer })).toBeNull();
    expect(screen.queryByRole('button', { name: t.finish })).toBeNull();
    expect(screen.queryByRole('button', { name: ru.ui.claim })).toBeNull();
    expect(screen.queryByRole('button', { name: t.confirm })).toBeNull();
  });

  it('still offers «Беру» on the same hookah once confirmed', () => {
    signIn(true);
    const live: Hookah = { ...(hookahFixture as { started: Hookah }).started, object_id: 'o1' };
    useHallStore.setState((s) => ({ state: s.state === null ? null : { ...s.state, hookahs: [live] } }));
    renderSheet();
    expect(screen.getByRole('button', { name: ru.ui.claim })).toBeTruthy();
  });
});
