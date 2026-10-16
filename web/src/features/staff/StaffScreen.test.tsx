import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import meFixture from '../../../../contracts/fixtures/me.json';
import type { JoinCode, Me, Staff, StaffPatch } from '../../api/types';
import { ru } from '../../i18n/ru';
import { useMeStore } from '../../store/me';
import StaffScreen from './StaffScreen';

const base = (meFixture as { response: Me }).response;
const t = ru.staff;

const member = (id: string, name: string, role: Staff['role'], blocked = false): Staff => ({
  id,
  venue_id: base.venue.id,
  display_name: name,
  role,
  theme: 'dark',
  blocked,
  confirmed: true,
  merged_into: null,
  merged_into_name: null,
  on_shift: false,
  shift_started_at: null,
});
const asel = member('owner', 'Асель', 'owner');
const aigerim = member('admin', 'Айгерим', 'admin');
const erlan = member('erlan', 'Ерлан', 'master');
const timur = member('timur', 'Тимур', 'master', true);
const everyone = [asel, aigerim, erlan, timur];

const getStaff = vi.hoisted(() => vi.fn<() => Promise<Staff[]>>());
const patchStaff = vi.hoisted(() => vi.fn<(id: string, p: StaffPatch) => Promise<Staff>>());
const rotateCode = vi.hoisted(() => vi.fn<() => Promise<JoinCode>>());
vi.mock('../../api/endpoints', () => ({ getStaff, patchStaff, rotateCode, getMe: vi.fn() }));

function signIn(as: Staff) {
  useMeStore.setState({ status: 'ready', me: { ...base, staff: as }, error: null });
}

function renderStaff() {
  const router = createMemoryRouter(
    [
      { path: '/settings/staff', element: <StaffScreen /> },
      { path: '/settings/profile', element: <p>profile</p> },
    ],
    { initialEntries: ['/settings/staff'] },
  );
  render(<RouterProvider router={router} />);
}

// The block of one member: the nearest ancestor with the module class "member", not "memberHead".
const card = (name: string) => {
  for (let el: HTMLElement | null = screen.getByText(name); el !== null; el = el.parentElement) {
    if (/(^|\s)_member_/.test(el.className)) return el;
  }
  throw new Error(`no card for ${name}`);
};

beforeEach(() => {
  getStaff.mockResolvedValue(everyone);
});
afterEach(() => {
  cleanup();
  getStaff.mockReset();
  patchStaff.mockReset();
  rotateCode.mockReset();
});

describe('StaffScreen', () => {
  it('shows a master why the screen is closed and never lists anyone', () => {
    signIn(erlan);
    renderStaff();
    expect(screen.getByText(t.forbidden.title)).toBeTruthy();
    expect(getStaff).not.toHaveBeenCalled();
  });

  it('gives the owner the role switch and the block on everyone else (tech.md §7 v8)', async () => {
    signIn(asel);
    renderStaff();
    await screen.findByText('Ерлан');
    expect(within(card('Асель')).queryAllByRole('button')).toHaveLength(0);
    expect(within(card('Асель')).getByText(t.you)).toBeTruthy();
    expect(within(card('Айгерим')).getByRole('radio', { name: t.roles.admin }).getAttribute('aria-checked')).toBe('true');
    expect(within(card('Ерлан')).getByRole('button', { name: t.block })).toBeTruthy();
    expect(within(card('Тимур')).getByText(t.blocked)).toBeTruthy();
    expect(within(card('Тимур')).getByRole('button', { name: t.unblock })).toBeTruthy();
    expect(screen.getByRole('button', { name: t.rotate })).toBeTruthy();
  });

  it('gives an admin the block on masters only, and no code rotation', async () => {
    signIn(aigerim);
    renderStaff();
    await screen.findByText('Ерлан');
    expect(within(card('Ерлан')).getByRole('button', { name: t.block })).toBeTruthy();
    expect(within(card('Ерлан')).queryByRole('radio')).toBeNull();
    expect(within(card('Асель')).queryAllByRole('button')).toHaveLength(0);
    expect(within(card('Айгерим')).queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: t.rotate })).toBeNull();
  });

  it('asks before a block and puts the answer in the list', async () => {
    signIn(asel);
    renderStaff();
    await screen.findByText('Ерлан');
    patchStaff.mockResolvedValue({ ...erlan, blocked: true });
    fireEvent.click(within(card('Ерлан')).getByRole('button', { name: t.block }));
    expect(patchStaff).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog', { name: t.blockTitle })).getByRole('button', { name: t.blockConfirm }));
    await screen.findByText(t.blockedDone('Ерлан'));
    expect(patchStaff).toHaveBeenCalledWith('erlan', { blocked: true });
    expect(within(card('Ерлан')).getByText(t.blocked)).toBeTruthy();
  });

  it('promotes a master from the role switch', async () => {
    signIn(asel);
    renderStaff();
    await screen.findByText('Ерлан');
    patchStaff.mockResolvedValue({ ...erlan, role: 'admin' });
    fireEvent.click(within(card('Ерлан')).getByRole('radio', { name: t.roles.admin }));
    await screen.findByText(t.roleDone('Ерлан', t.roles.admin));
    expect(patchStaff).toHaveBeenCalledWith('erlan', { role: 'admin' });
  });

  it('rotates the code after a confirmation and shows the new one', async () => {
    signIn(asel);
    renderStaff();
    await screen.findByText('Ерлан');
    rotateCode.mockResolvedValue({ join_code: '0042' });
    fireEvent.click(screen.getByRole('button', { name: t.rotate }));
    fireEvent.click(screen.getByRole('button', { name: t.rotateConfirm }));
    await screen.findByText(t.rotated('0042'));
    expect(screen.getByText('0042')).toBeTruthy();
    expect(useMeStore.getState().me?.venue.join_code).toBe('0042');
  });

  it('offers a retry when the list did not load', async () => {
    signIn(asel);
    getStaff.mockReset();
    getStaff.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(everyone);
    renderStaff();
    fireEvent.click(await screen.findByRole('button', { name: t.retry }));
    expect(await screen.findByText('Ерлан')).toBeTruthy();
  });
});
