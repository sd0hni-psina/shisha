import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import meFixture from '../../../../contracts/fixtures/me.json';
import type { JoinCode, Me, Shift, Staff, StaffPatch, StaffSession } from '../../api/types';
import { ru } from '../../i18n/ru';
import { useMeStore } from '../../store/me';
import StaffScreen from './StaffScreen';

const base = (meFixture as { response: Me }).response;
const t = ru.staff;

const member = (id: string, name: string, role: Staff['role'], blocked = false, over: Partial<Staff> = {}): Staff => ({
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
  ...over,
});
const asel = member('owner', 'Асель', 'owner');
const aigerim = member('admin', 'Айгерим', 'admin');
const erlan = member('erlan', 'Ерлан', 'master');
const timur = member('timur', 'Тимур', 'master', true);
const everyone = [asel, aigerim, erlan, timur];

const getStaff = vi.hoisted(() => vi.fn<() => Promise<Staff[]>>());
const patchStaff = vi.hoisted(() => vi.fn<(id: string, p: StaffPatch) => Promise<Staff>>());
const rotateCode = vi.hoisted(() => vi.fn<() => Promise<JoinCode>>());
const confirmStaff = vi.hoisted(() => vi.fn<(id: string) => Promise<Staff>>());
const mergeStaff = vi.hoisted(() => vi.fn<(id: string, body: { into_staff_id: string }) => Promise<Staff>>());
const getStaffSessions = vi.hoisted(() => vi.fn<(id: string) => Promise<StaffSession[]>>());
const revokeStaffSessions = vi.hoisted(() => vi.fn<(id: string) => Promise<void>>());
const forceEndShift = vi.hoisted(() => vi.fn<(id: string) => Promise<Shift>>());
vi.mock('../../api/endpoints', () => ({ forceEndShift, getStaff, patchStaff, rotateCode, confirmStaff, mergeStaff, getStaffSessions, revokeStaffSessions, getMe: vi.fn() }));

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
  confirmStaff.mockReset();
  mergeStaff.mockReset();
  getStaffSessions.mockReset();
  revokeStaffSessions.mockReset();
  forceEndShift.mockReset();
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
    // Own row keeps no role switch and no block, but devices stays available (tech.md §7 v13, T6).
    expect(within(card('Асель')).getByRole('button', { name: t.devices })).toBeTruthy();
    expect(within(card('Асель')).queryAllByRole('button')).toHaveLength(1);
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
    // Neither the owner's row nor the admin's own keeps role or block, but devices has no such gate
    // (tech.md §7 v13, T6): GET and POST /staff/{id}/sessions ask only that the actor manage staff.
    expect(within(card('Асель')).queryAllByRole('button')).toHaveLength(1);
    expect(within(card('Асель')).getByRole('button', { name: t.devices })).toBeTruthy();
    expect(within(card('Айгерим')).queryAllByRole('button')).toHaveLength(1);
    expect(within(card('Айгерим')).getByRole('button', { name: t.devices })).toBeTruthy();
    expect(screen.queryByRole('button', { name: t.rotate })).toBeNull();
  });

  // tech.md §12 v14, P2: the administrator closes a forgotten shift, never their own from here.
  it('shows who is on shift and closes a forgotten one after a question', async () => {
    const since = '2026-09-23T18:00:00Z';
    const boss = { ...aigerim, on_shift: true, shift_started_at: since };
    getStaff.mockResolvedValue([asel, boss, { ...erlan, on_shift: true, shift_started_at: since }, timur]);
    forceEndShift.mockResolvedValue({ id: 's', staff_id: 'erlan', started_at: since, ended_at: since, ended_by: 'admin' });
    signIn(boss);
    renderStaff();
    await screen.findByText('Ерлан');
    expect(within(card('Ерлан')).getByText(/^На смене с \d\d:\d\d$/)).toBeTruthy();
    expect(within(card('Айгерим')).queryByRole('button', { name: t.endShift })).toBeNull();
    expect(within(card('Тимур')).queryByRole('button', { name: t.endShift })).toBeNull();

    fireEvent.click(within(card('Ерлан')).getByRole('button', { name: t.endShift }));
    expect(forceEndShift).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog', { name: t.endShiftTitle })).getByRole('button', { name: t.endShiftConfirm }));
    await screen.findByText(t.endShiftDone('Ерлан'));
    expect(forceEndShift).toHaveBeenCalledWith('erlan');
    expect(within(card('Ерлан')).queryByText(/^На смене с/)).toBeNull();
  });

  it('keeps a merged record out of the pending card (tech.md §12 v14, P10)', async () => {
    getStaff.mockResolvedValue([asel, erlan, member('dup', 'Ерлн', 'master', true, { confirmed: false, merged_into: 'erlan', merged_into_name: 'Ерлан' })]);
    signIn(asel);
    renderStaff();
    await screen.findByText('Ерлн');
    expect(screen.queryByText(t.pendingTitle)).toBeNull();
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

  it('asks before a role change and sends it only once confirmed (tech.md §12 v15)', async () => {
    signIn(asel);
    renderStaff();
    await screen.findByText('Ерлан');
    patchStaff.mockResolvedValue({ ...erlan, role: 'admin' });
    fireEvent.click(within(card('Ерлан')).getByRole('radio', { name: t.roles.admin }));
    expect(patchStaff).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: t.roleTitles.admin });
    expect(within(dialog).getByText(t.roleMessages.admin('Ерлан'))).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: t.roleConfirm }));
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

// tech.md §7 v13, P10: a master a join code did not match waits here until an administrator confirms.
describe('pending confirmation', () => {
  it('lists an unconfirmed master above the roster and confirms them', async () => {
    const waiting = member('new1', 'Данияр', 'master', false, { confirmed: false });
    signIn(asel);
    getStaff.mockResolvedValue([...everyone, waiting]);
    renderStaff();
    await screen.findByText(t.pendingTitle);
    expect(screen.getAllByText('Данияр')).toHaveLength(2);
    confirmStaff.mockResolvedValue({ ...waiting, confirmed: true });
    fireEvent.click(screen.getByRole('button', { name: t.confirm }));
    await screen.findByText(t.confirmedDone('Данияр'));
    expect(confirmStaff).toHaveBeenCalledWith('new1');
    expect(screen.queryByText(t.pendingTitle)).toBeNull();
  });
});

// tech.md §7 v13, P10: the owner and an admin may rename anyone staffActions lets them block.
describe('rename', () => {
  it('opens prefilled with the current name and saves the new one', async () => {
    signIn(asel);
    renderStaff();
    await screen.findByText('Ерлан');
    fireEvent.click(within(card('Ерлан')).getByRole('button', { name: t.rename }));
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: t.renameLabel });
    expect(input.value).toBe('Ерлан');
    fireEvent.change(input, { target: { value: 'Ержан' } });
    patchStaff.mockResolvedValue({ ...erlan, display_name: 'Ержан' });
    fireEvent.click(screen.getByRole('button', { name: t.save }));
    await screen.findByText(t.renameDone('Ержан'));
    expect(patchStaff).toHaveBeenCalledWith('erlan', { display_name: 'Ержан' });
    expect(screen.getByText('Ержан')).toBeTruthy();
  });
});

// tech.md §7 v13, P10: folds a duplicate master into another, offered only between masters.
describe('merge', () => {
  it('picks a target from the other masters and merges after a confirmation', async () => {
    signIn(asel);
    renderStaff();
    await screen.findByText('Ерлан');
    expect(within(card('Асель')).queryByRole('button', { name: t.merge })).toBeNull();
    fireEvent.click(within(card('Ерлан')).getByRole('button', { name: t.merge }));
    fireEvent.click(screen.getByRole('button', { name: 'Тимур' }));
    mergeStaff.mockResolvedValue(timur);
    fireEvent.click(within(screen.getByRole('dialog', { name: t.mergeConfirmTitle })).getByRole('button', { name: t.mergeConfirm }));
    await screen.findByText(t.mergedDone('Ерлан', 'Тимур'));
    expect(mergeStaff).toHaveBeenCalledWith('erlan', { into_staff_id: 'timur' });
    expect(within(card('Ерлан')).getByText(t.mergedWith('Тимур'))).toBeTruthy();
  });

  it('says there is nobody to merge with when no other master is left', async () => {
    signIn(asel);
    getStaff.mockResolvedValue([asel, aigerim, erlan]);
    renderStaff();
    await screen.findByText('Ерлан');
    fireEvent.click(within(card('Ерлан')).getByRole('button', { name: t.merge }));
    expect(screen.getByText(t.mergeNone)).toBeTruthy();
  });
});

// tech.md §7 v13, T6: the device list of GET /staff/{id}/sessions and ending them all at once.
describe('devices', () => {
  it('lists sessions by last seen and ends them after a confirmation', async () => {
    signIn(asel);
    renderStaff();
    await screen.findByText('Ерлан');
    getStaffSessions.mockResolvedValue([{ id: 'sess1', user_agent: 'iPhone', created_at: '2026-09-20T10:00:00Z', last_seen_at: '2026-09-23T18:00:00Z' }]);
    fireEvent.click(within(card('Ерлан')).getByRole('button', { name: t.devices }));
    expect(await screen.findByText('iPhone')).toBeTruthy();
    expect(getStaffSessions.mock.calls[0]?.[0]).toBe('erlan');
    revokeStaffSessions.mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole('button', { name: t.endSessions }));
    fireEvent.click(within(screen.getByRole('dialog', { name: t.endSessionsTitle })).getByRole('button', { name: t.endSessionsConfirm }));
    await screen.findByText(t.endSessionsDone('Ерлан'));
    expect(revokeStaffSessions).toHaveBeenCalledWith('erlan');
  });

  it('shows the empty state without a session', async () => {
    signIn(asel);
    renderStaff();
    await screen.findByText('Ерлан');
    getStaffSessions.mockResolvedValue([]);
    fireEvent.click(within(card('Ерлан')).getByRole('button', { name: t.devices }));
    expect(await screen.findByText(t.noSessions)).toBeTruthy();
  });
});

// tech.md §7 v13, P10: a merged record keeps nothing to act on, only the badge naming its survivor.
describe('a merged member', () => {
  it('shows the merged badge instead of a role and offers no actions at all', async () => {
    const merged = member('old1', 'Нурлан', 'master', false, { merged_into: 'erlan', merged_into_name: 'Ерлан' });
    signIn(asel);
    getStaff.mockResolvedValue([...everyone, merged]);
    renderStaff();
    await screen.findByText('Нурлан');
    expect(within(card('Нурлан')).getByText(t.mergedWith('Ерлан'))).toBeTruthy();
    expect(within(card('Нурлан')).queryByText(t.roles.master)).toBeNull();
    expect(within(card('Нурлан')).queryAllByRole('button')).toHaveLength(0);
    expect(within(card('Нурлан')).queryByRole('radio')).toBeNull();
  });
});
