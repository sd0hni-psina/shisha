import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ru } from '../../i18n/ru';
import { useHallStore } from '../../store/hall';
import { ConnectionPanel } from './ConnectionPanel';

const startHall = vi.fn();
const stopHall = vi.fn();
const sendEcho = vi.fn();

beforeEach(() => {
  useHallStore.setState({ startHall, stopHall, sendEcho, connection: 'closed', seq: null, state: null, lastEcho: null });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ConnectionPanel', () => {
  // tech.md §9 v12, T26: the socket lives at the app level, not with this panel. Leaving the screen
  // must not stop it for the rest of the app, which still needs it after the master leaves settings.
  it('asks for the hall connection on mount and never stops it on unmount', () => {
    const { unmount } = render(<ConnectionPanel hallId="h1" />);
    expect(startHall).toHaveBeenCalledWith('h1');
    unmount();
    expect(stopHall).not.toHaveBeenCalled();
  });

  it('says the link is down in words and keeps the echo button off', () => {
    render(<ConnectionPanel hallId="h1" />);
    expect(screen.getByText(ru.ws.status.closed)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: ru.ws.echo }).disabled).toBe(true);
  });

  it('shows the hall, seq and last echo once online and sends an echo', () => {
    useHallStore.setState({
      connection: 'open',
      seq: 42,
      lastEcho: { payload: {}, from_staff_id: 's1', seq: 42 },
      state: {
        server_time: '2026-09-23T18:00:00Z',
        hall: { id: 'h1', venue_id: 'v', name: 'Зал у окна', field_w: 160, field_h: 100, sort_order: 0 },
        plan: { version: 1, steps: [], warn_before_sec: 60, grace_sec: 120, missed_after_sec: 600, escalate_after_sec: 180, push_repeat_sec: 120, push_max_attempts: 3 },
        objects: [],
        hookahs: [],
        staff_online: [{ id: 's1', display_name: 'Ерлан' }],
      },
    });
    render(<ConnectionPanel hallId="h1" />);
    expect(screen.getByText(ru.ws.status.open)).toBeTruthy();
    expect(screen.getByText('Зал у окна')).toBeTruthy();
    expect(screen.getByText('42')).toBeTruthy();
    expect(screen.getByText('#42')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ru.ws.echo }));
    expect(sendEcho).toHaveBeenCalledWith(expect.objectContaining({ text: ru.ws.echoText }));
  });

  // tech.md §12 v12, T32: the WS echo type is unavailable in prod anyway (§9 v11); a button with no
  // action would confuse the owner more than its absence.
  it('hides the echo button in the production build', () => {
    vi.stubEnv('PROD', true);
    render(<ConnectionPanel hallId="h1" />);
    expect(screen.queryByRole('button', { name: ru.ws.echo })).toBeNull();
    vi.unstubAllEnvs();
  });
});
