import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Hall, Hookah, Me, ServiceEvent, Shift, Staff } from '../../api/types';
import { clockTime } from '../../domain/countdown';
import { ru } from '../../i18n/ru';
import type { PushOutcome } from '../../push/sync';
import { useHallStore } from '../../store/hall';
import { useMeStore } from '../../store/me';
import { HallBar } from './HallBar';

const t = ru.hall;

const startShift = vi.hoisted(() => vi.fn<() => Promise<Shift>>());
const endShift = vi.hoisted(() => vi.fn<() => Promise<Shift>>());
const getPushState = vi.hoisted(() => vi.fn());
const enablePush = vi.hoisted(() => vi.fn<() => Promise<PushOutcome>>());
vi.mock('../../api/endpoints', () => ({ startShift, endShift, getPushState }));
vi.mock('../../push/sync', () => ({ enablePush }));
vi.mock('../../store/session', () => ({ pushApi: {} }));

const hall: Hall = { id: 'h1', venue_id: 'v', name: 'Зал у окна', field_w: 160, field_h: 100, sort_order: 0 };

function staff(over: Partial<Staff> = {}): Staff {
  return {
    id: 's1', venue_id: 'v', display_name: 'Ерлан', role: 'master', theme: 'dark', blocked: false,
    confirmed: true, merged_into: null, merged_into_name: null, on_shift: false, shift_started_at: null,
    ...over,
  };
}

function me(over: Partial<Staff> = {}): Me {
  return {
    staff: staff(over),
    venue: { id: 'v', name: 'Кальянная', join_code: '4815', timezone: 'Asia/Atyrau' },
    halls: [hall],
  };
}

function signIn(over: Partial<Staff> = {}) {
  useMeStore.setState({ status: 'ready', me: me(over), error: null });
}

const event = (id: string, state: ServiceEvent['state']): ServiceEvent => ({
  id,
  hookah_id: 'k',
  seq: 1,
  kind: 'shake',
  title: 'Стряхните угли',
  due_at: '2026-09-23T18:05:00Z',
  state,
  claimed_by: null,
  claimed_by_name: null,
  claimed_at: null,
  confirmed_by: null,
  confirmed_by_name: null,
  confirmed_at: null,
  confirmed_early: false,
});

const hookah = (id: string, events: ServiceEvent[]): Hookah => ({
  id,
  object_id: `o-${id}`,
  hall_id: 'h1',
  state: 'active',
  started_at: '2026-09-23T18:00:00Z',
  expires_at: '2026-09-23T19:20:00Z',
  finished_at: null,
  started_by: 's1',
  started_by_name: 'Ерлан',
  started_offset_sec: 0,
  status: 'green',
  warn_before_sec: 60,
  grace_sec: 120,
  events,
});

function setHall(hookahs: Hookah[] = []) {
  useHallStore.setState({
    connection: 'open',
    seq: 1,
    state: {
      server_time: '2026-09-23T18:00:00Z',
      hall,
      plan: { version: 1, steps: [], warn_before_sec: 60, grace_sec: 120, missed_after_sec: 600, escalate_after_sec: 180, push_repeat_sec: 120, push_max_attempts: 3 },
      objects: [],
      hookahs,
      staff_online: [],
    },
  });
}

function renderBar() {
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<HallBar hallId="h1" view="hall" landscape={false} />} />
        <Route path="/settings/profile" element={<p>profile</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

const sinceLabel = t.shift.onSince(clockTime(Date.parse('2026-09-23T18:00:00Z'), 'Asia/Atyrau'));

beforeEach(() => {
  setHall();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('HallBar shift (tech.md §12 v13 and v15, P2)', () => {
  it('warns that pushes will not come and starts a shift straight from the banner', async () => {
    signIn();
    startShift.mockResolvedValue({ id: 'sh1', staff_id: 's1', started_at: '2026-09-23T18:00:00Z', ended_at: null, ended_by: null });
    renderBar();
    expect(screen.getByText(t.shift.notStarted)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.shift.start }));
    expect(startShift).toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: sinceLabel })).toBeTruthy();
    expect(useMeStore.getState().me?.staff.on_shift).toBe(true);
    expect(screen.queryByText(t.shift.notStarted)).toBeNull();
  });

  it('asks before ending a shift and reverts the badge once it ends', async () => {
    signIn({ on_shift: true, shift_started_at: '2026-09-23T18:00:00Z' });
    endShift.mockResolvedValue({ id: 'sh1', staff_id: 's1', started_at: '2026-09-23T18:00:00Z', ended_at: '2026-09-23T20:00:00Z', ended_by: 's1' });
    renderBar();
    fireEvent.click(screen.getByRole('button', { name: sinceLabel }));
    expect(endShift).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog', { name: t.shift.endTitle })).getByRole('button', { name: t.shift.endConfirm }));
    expect(endShift).toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: t.shift.start })).toBeTruthy();
  });

  it('tells an unconfirmed master what they wait for, no shift action', () => {
    signIn({ confirmed: false });
    renderBar();
    expect(screen.getByText(t.shift.pending)).toBeTruthy();
    expect(screen.queryByRole('button', { name: t.shift.start })).toBeNull();
    expect(screen.queryByRole('button', { name: t.shift.pending })).toBeNull();
  });

  it('says nothing about shifts to the owner', () => {
    signIn({ role: 'owner' });
    renderBar();
    expect(screen.queryByRole('button', { name: t.shift.start })).toBeNull();
    expect(screen.queryByText(t.shift.pending)).toBeNull();
  });
});

describe('HallBar missed badge (tech.md §12 v13, P3)', () => {
  it('counts missed events across every hookah of the hall', () => {
    signIn();
    setHall([hookah('k1', [event('e1', 'missed')]), hookah('k2', [event('e2', 'missed'), event('e3', 'due')])]);
    renderBar();
    expect(screen.getByText(t.missed(2))).toBeTruthy();
  });

  it('shows nothing when no event is missed', () => {
    signIn();
    setHall([hookah('k1', [event('e1', 'due')])]);
    renderBar();
    expect(screen.queryByText(/Пропущено/)).toBeNull();
  });
});

describe('HallBar connection (tech.md §12 v15)', () => {
  it('names the connection only while it is not open', () => {
    signIn({ on_shift: true, shift_started_at: '2026-09-23T18:00:00Z' });
    renderBar();
    expect(screen.queryByText(ru.ws.status.open)).toBeNull();
    cleanup();
    useHallStore.setState({ connection: 'connecting' });
    renderBar();
    expect(screen.getByText(ru.ws.status.connecting)).toBeTruthy();
  });
});

describe('HallBar push banner (tech.md §12 v15, T11)', () => {
  const onShift = { on_shift: true, shift_started_at: '2026-09-23T18:00:00Z' };
  const tap = () => fireEvent.click(screen.getByRole('button', { name: ru.push.turnOn }));

  it('waits behind the shift banner, one banner at a time', () => {
    signIn();
    renderBar();
    expect(screen.getByText(t.shift.notStarted)).toBeTruthy();
    expect(screen.queryByText(ru.push.off)).toBeNull();
  });

  it('asks for push from the tap and leaves once subscribed', async () => {
    signIn(onShift);
    enablePush.mockResolvedValue('subscribed');
    renderBar();
    tap();
    expect(enablePush).toHaveBeenCalledWith(expect.anything(), { prompt: true });
    await waitFor(() => expect(screen.queryByText(ru.push.off)).toBeNull());
  });

  it('stays when the prompt was closed without an answer', async () => {
    signIn(onShift);
    enablePush.mockResolvedValue('default');
    renderBar();
    tap();
    await act(async () => Promise.resolve());
    expect(screen.getByText(ru.push.off)).toBeTruthy();
  });

  it.each<PushOutcome>(['denied', 'failed', 'needs_install', 'no_vapid'])('leads to the profile on %s', async (outcome) => {
    signIn(onShift);
    enablePush.mockResolvedValue(outcome);
    renderBar();
    tap();
    expect(await screen.findByText('profile')).toBeTruthy();
  });
});
