import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ru } from '../../i18n/ru';
import { Sheet } from '../../ui';
import { resetSheetTrackerForTests } from '../../ui/sheetTracker';
import { UpdatePrompt } from './UpdatePrompt';
import { useUpdateStore } from './updateStore';

const applyUpdate = vi.hoisted(() => vi.fn());
vi.mock('../../push/registration', () => ({ applyUpdate }));

const isRequestInFlight = vi.hoisted(() => vi.fn(() => false));
vi.mock('../../api/client', () => ({ isRequestInFlight }));

function visible() {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

beforeEach(() => {
  useUpdateStore.setState({ ready: false, expanded: false });
  isRequestInFlight.mockReturnValue(false);
});
afterEach(() => {
  cleanup();
  resetSheetTrackerForTests();
  applyUpdate.mockReset();
});

describe('UpdatePrompt', () => {
  it('shows neither the badge nor the sheet until a new build takes control', () => {
    render(<UpdatePrompt />);
    expect(screen.queryByRole('button', { name: ru.pwa.update.badge })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  // tech.md §12 v12, T20: no popup on its own any more, only the floating badge.
  it('shows the badge once announced, without opening the sheet', () => {
    render(<UpdatePrompt />);
    act(() => useUpdateStore.getState().announce());
    expect(screen.getByRole('button', { name: ru.pwa.update.badge })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens the sheet on a tap on the badge, offers the reload, and "Позже" hides it but keeps the badge', () => {
    render(<UpdatePrompt />);
    act(() => useUpdateStore.getState().announce());
    fireEvent.click(screen.getByRole('button', { name: ru.pwa.update.badge }));
    expect(screen.getByRole('dialog', { name: ru.pwa.update.title })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: ru.pwa.update.apply }));
    expect(applyUpdate).toHaveBeenCalledTimes(1);
  });

  it('"Позже" closes the sheet and leaves the badge for a later tap', () => {
    render(<UpdatePrompt />);
    act(() => useUpdateStore.getState().announce());
    fireEvent.click(screen.getByRole('button', { name: ru.pwa.update.badge }));
    fireEvent.click(screen.getByRole('button', { name: ru.pwa.update.later }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: ru.pwa.update.badge })).toBeTruthy();
  });

  // tech.md §12 v12, T20: the whole point of the slice 7 fix.
  it('applies itself on the first background return with no sheet open and no request in flight', () => {
    render(<UpdatePrompt />);
    act(() => useUpdateStore.getState().announce());
    visible();
    expect(applyUpdate).toHaveBeenCalledTimes(1);
  });

  it('waits when a sheet is open elsewhere', () => {
    const { rerender } = render(
      <>
        <UpdatePrompt />
        <Sheet open onClose={() => undefined} title="Перенос">
          тело
        </Sheet>
      </>,
    );
    act(() => useUpdateStore.getState().announce());
    visible();
    expect(applyUpdate).not.toHaveBeenCalled();

    rerender(
      <>
        <UpdatePrompt />
        <Sheet open={false} onClose={() => undefined} title="Перенос">
          тело
        </Sheet>
      </>,
    );
    visible();
    expect(applyUpdate).toHaveBeenCalledTimes(1);
  });

  it('waits when a request is in flight', () => {
    isRequestInFlight.mockReturnValue(true);
    render(<UpdatePrompt />);
    act(() => useUpdateStore.getState().announce());
    visible();
    expect(applyUpdate).not.toHaveBeenCalled();

    isRequestInFlight.mockReturnValue(false);
    visible();
    expect(applyUpdate).toHaveBeenCalledTimes(1);
  });

  it('does nothing on a visibility change to hidden', () => {
    render(<UpdatePrompt />);
    act(() => useUpdateStore.getState().announce());
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(applyUpdate).not.toHaveBeenCalled();
  });
});
