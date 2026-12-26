import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Me } from '../../api/types';
import type { Task } from '../../domain/tasks';
import { ru } from '../../i18n/ru';
import { useMeStore } from '../../store/me';
import { TaskList } from './TaskList';

function signIn(confirmed: boolean) {
  const me: Me = {
    staff: {
      id: 's1', venue_id: 'v', display_name: 'Ерлан', role: 'master', theme: 'dark', blocked: false,
      confirmed, merged_into: null, merged_into_name: null, on_shift: false, shift_started_at: null,
    },
    venue: { id: 'v', name: 'Кальянная', join_code: '4815', timezone: 'Asia/Atyrau' },
    halls: [],
  };
  useMeStore.setState({ status: 'ready', me, error: null });
}

const task = (over: Partial<Task> = {}): Task => ({
  key: 'e1',
  objectId: '15',
  hookahId: 'k',
  kind: 'shake',
  title: 'Стряхните угли',
  deadlineMs: Date.parse('2026-09-23T18:05:00Z'),
  tone: 'red',
  eventId: null,
  claimedBy: null,
  claimedByMe: false,
  confirmable: false,
  ...over,
});

const names = { '15': 'Стол 15' };
const now = Date.parse('2026-09-23T18:20:00Z');

afterEach(() => cleanup());

// tech.md §12 v13, P3: the third group of the list, same tone as the hall bar's «Пропущено N» badge.
describe('TaskList missed group', () => {
  it('renders a missed row with no taker and no action (tech.md §12 v13: «без right»)', () => {
    const taken = task({ claimedBy: 'Тимур' });
    render(<TaskList tasks={[]} upcoming={[]} missed={[taken]} names={names} now={now} onOpen={() => undefined} />);
    expect(screen.getByText(ru.tasks.missed)).toBeTruthy();
    const row = screen.getByRole('button', { name: /Стол 15/ });
    expect(within(row).queryAllByRole('button')).toEqual([]);
    expect(screen.queryByText('Тимур')).toBeNull();
  });

  it('still opens the hookah sheet on a tap, informational as the row is', () => {
    const onOpen = vi.fn();
    render(<TaskList tasks={[]} upcoming={[]} missed={[task()]} names={names} now={now} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole('button', { name: /Стол 15/ }));
    expect(onOpen).toHaveBeenCalledWith('15');
  });

  it('leaves out the group entirely with nothing missed', () => {
    render(<TaskList tasks={[]} upcoming={[]} missed={[]} names={names} now={now} onOpen={() => undefined} />);
    expect(screen.queryByText(ru.tasks.missed)).toBeNull();
  });
});

// tech.md §12 v13, P10: an unconfirmed master reads the list as usual, but «Выполнено» stays hidden.
describe('TaskList hides «Выполнено» from an unconfirmed master', () => {
  const mine = task({ eventId: 'e1', claimedBy: 'Я', claimedByMe: true, confirmable: true });

  it('offers «Выполнено» on a self-claimed confirmable task once confirmed', () => {
    signIn(true);
    render(<TaskList tasks={[mine]} upcoming={[]} missed={[]} names={names} now={now} onOpen={() => undefined} />);
    expect(screen.getByRole('button', { name: ru.hookah.confirm })).toBeTruthy();
  });

  it('hides it and falls back to nothing while unconfirmed', () => {
    signIn(false);
    render(<TaskList tasks={[mine]} upcoming={[]} missed={[]} names={names} now={now} onOpen={() => undefined} />);
    expect(screen.queryByRole('button', { name: ru.hookah.confirm })).toBeNull();
  });
});
