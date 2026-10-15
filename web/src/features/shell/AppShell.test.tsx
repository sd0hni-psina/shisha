import { act, cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NAVIGATE_MESSAGE } from '../../push/notifications';
import { useNotice } from '../hall/notice';
import AppShell from './AppShell';

class FakeContainer extends EventTarget {
  send(data: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}

function renderShell() {
  const router = createMemoryRouter(
    [
      {
        element: <AppShell />,
        children: [
          { path: '/', element: <div>child screen</div> },
          { path: '/hall/:hallId/object/:objectId', element: <div>object sheet</div> },
        ],
      },
    ],
    { initialEntries: ['/'] },
  );
  render(<RouterProvider router={router} />);
  return router;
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

  // tech.md §10 v12 (P6): a task banner stays until its own action is tapped, not on a timer.
  it('keeps a sticky notice on screen past its normal timeout', () => {
    renderShell();
    act(() => {
      useNotice.getState().show({ message: 'Стол 15 · Стряхните угли', tone: 'yellow', actionTitle: 'Открыть', onAction: () => undefined, sticky: true });
    });
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText('Стол 15 · Стряхните угли')).toBeTruthy();
  });

  // tech.md §10 v12, T15: the service worker's navigate message routes the open app without a reload.
  it('routes through the app router on a navigate message from the service worker', () => {
    const container = new FakeContainer();
    Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true });
    try {
      renderShell();
      act(() => {
        container.send({ type: NAVIGATE_MESSAGE, url: 'https://timer.example.kz/hall/h1/object/o1?x=1' });
      });
      expect(screen.getByText('object sheet')).toBeTruthy();
    } finally {
      // @ts-expect-error restoring jsdom's own descriptor
      delete navigator.serviceWorker;
    }
  });

  it('ignores a malformed url instead of throwing', () => {
    const container = new FakeContainer();
    Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true });
    try {
      renderShell();
      expect(() =>
        act(() => {
          container.send({ type: NAVIGATE_MESSAGE, url: 'not a url' });
        }),
      ).not.toThrow();
      expect(screen.getByText('child screen')).toBeTruthy();
    } finally {
      // @ts-expect-error restoring jsdom's own descriptor
      delete navigator.serviceWorker;
    }
  });
});
