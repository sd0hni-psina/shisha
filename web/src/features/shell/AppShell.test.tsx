import { act, cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useNotice } from '../hall/notice';
import AppShell from './AppShell';

function renderShell() {
  const router = createMemoryRouter([{ element: <AppShell />, children: [{ path: '/', element: <div>child screen</div> }] }], {
    initialEntries: ['/'],
  });
  render(<RouterProvider router={router} />);
}

beforeEach(() => {
  vi.useFakeTimers();
  useNotice.setState({ notice: null });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// tech.md §10 v12, T9: the toast host used to live only inside the hall route.
describe('AppShell', () => {
  it('renders the route under it', () => {
    renderShell();
    expect(screen.getByText('child screen')).toBeTruthy();
  });

  it('shows a notice raised from anywhere and clears it on its own after a few seconds', () => {
    renderShell();
    act(() => {
      useNotice.getState().show({ message: 'Стол 15 · Стряхните угли', tone: 'yellow' });
    });
    expect(screen.getByText('Стол 15 · Стряхните угли')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.queryByText('Стол 15 · Стряхните угли')).toBeNull();
  });

  it('gives a notice with an action twice as long before it clears', () => {
    renderShell();
    act(() => {
      useNotice.getState().show({ message: 'Нет связи. Действия вернутся, когда появится сеть', tone: 'red', actionTitle: 'Повторить', onAction: () => undefined });
    });
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.queryByText('Нет связи. Действия вернутся, когда появится сеть')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.queryByText('Нет связи. Действия вернутся, когда появится сеть')).toBeNull();
  });
});
