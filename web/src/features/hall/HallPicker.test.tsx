import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import meFixture from '../../../../contracts/fixtures/me.json';
import type { Me } from '../../api/types';
import { ru } from '../../i18n/ru';
import { useMeStore } from '../../store/me';
import { readSelectedHall } from '../../store/prefs';
import { HallPicker } from './HallPicker';

const base = (meFixture as { response: Me }).response;
const window2 = { ...base.halls[0], id: 'terrace', name: 'Терраса', sort_order: 1 } as Me['halls'][number];
const me: Me = { ...base, halls: [...base.halls, window2] };
const getMe = vi.hoisted(() => vi.fn<() => Promise<Me>>());
vi.mock('../../api/endpoints', () => ({ getMe }));

function renderPicker(open = true) {
  const onClose = vi.fn();
  const router = createMemoryRouter(
    [
      { path: '/hall/:hallId', element: <HallPicker open={open} current={base.halls[0]?.id ?? ''} onClose={onClose} /> },
    ],
    { initialEntries: [`/hall/${base.halls[0]?.id ?? ''}`] },
  );
  render(<RouterProvider router={router} />);
  return { router, onClose };
}

beforeEach(() => {
  getMe.mockResolvedValue(me);
});
afterEach(() => {
  cleanup();
  getMe.mockReset();
});

describe('HallPicker', () => {
  // A cold start straight into /hall/:id renders the bar before GET /me answers.
  it('renders without a member yet and fills in once GET /me answers', async () => {
    useMeStore.setState({ status: 'idle', me: null, error: null });
    renderPicker();
    expect(await screen.findByText('Терраса')).toBeTruthy();
  });

  it('marks the open hall and moves to the picked one', async () => {
    useMeStore.setState({ status: 'ready', me, error: null });
    const { router, onClose } = renderPicker();
    expect(await screen.findByText(ru.hall.picker.current)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Терраса/ }));
    expect(onClose).toHaveBeenCalled();
    expect(router.state.location.pathname).toBe('/hall/terrace');
    expect(readSelectedHall()).toBe('terrace');
  });
});
