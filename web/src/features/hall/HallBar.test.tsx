import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Hall, Hookah, Me, ServiceEvent, Shift, Staff } from '../../api/types';
import { clockTime } from '../../domain/countdown';
import { ru } from '../../i18n/ru';
import { useHallStore } from '../../store/hall';
import { useMeStore } from '../../store/me';
import { HallBar } from './HallBar';

const t = ru.hall;

const startShift = vi.hoisted(() => vi.fn<() => Promise<Shift>>());
const endShift = vi.hoisted(() => vi.fn<() => Promise<Shift>>());
const getPushState = vi.hoisted(() => vi.fn());
vi.mock('../../api/endpoints', () => ({ startShift, endShift, getPushState }));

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
      <HallBar hallId="h1" view="hall" landscape={false} />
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

describe('HallBar shift badge (tech.md §12 v13, P2)', () => {
  it('starts a shift straight from the badge, no confirmation', async () => {
    signIn();
    startShift.mockResolvedValue({ id: 'sh1', staff_id: 's1', started_at: '2026-09-23T18:00:00Z', ended_at: null, ended_by: null });
    renderBar();
    fireEvent.click(screen.getByRole('button', { name: t.shift.start }));
    expect(startShift).toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: sinceLabel })).toBeTruthy();
    expect(useMeStore.getState().me?.staff.on_shift).toBe(true);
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

  it('shows a plain badge for an unconfirmed master, no shift action', () => {
    signIn({ confirmed: false });
    renderBar();
    expect(screen.getByText(t.shift.pending)).toBeTruthy();
    expect(screen.queryByRole('button', { name: t.shift.start })).toBeNull();
    expect(screen.queryByRole('button', { name: t.shift.pending })).toBeNull();
  });

  it('gives the owner no shift badge at all', () => {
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
