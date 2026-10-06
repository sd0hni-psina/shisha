import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ru } from '../../i18n/ru';
import { UpdatePrompt } from './UpdatePrompt';
import { useUpdateStore } from './updateStore';

const applyUpdate = vi.hoisted(() => vi.fn());
vi.mock('../../push/registration', () => ({ applyUpdate }));

beforeEach(() => {
  useUpdateStore.setState({ ready: false, dismissed: false });
});
afterEach(cleanup);

describe('UpdatePrompt', () => {
  it('stays hidden until a new build takes control', () => {
    render(<UpdatePrompt />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('offers the reload once an update is announced', () => {
    render(<UpdatePrompt />);
    act(() => useUpdateStore.getState().announce());
    expect(screen.getByRole('dialog', { name: ru.pwa.update.title })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ru.pwa.update.apply }));
    expect(applyUpdate).toHaveBeenCalledTimes(1);
  });

  it('hides on "Позже" and comes back with the next announcement', () => {
    render(<UpdatePrompt />);
    act(() => useUpdateStore.getState().announce());
    fireEvent.click(screen.getByRole('button', { name: ru.pwa.update.later }));
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => useUpdateStore.getState().announce());
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
