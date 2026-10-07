import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ru } from '../../i18n/ru';
import { PushPanel } from './PushPanel';

const push = vi.hoisted(() => ({
  pushSupport: vi.fn(),
  permissionState: vi.fn(),
  requestPermission: vi.fn(),
  isIos: vi.fn(),
  isStandalone: vi.fn(),
  currentSubscription: vi.fn(),
  getVapidKey: vi.fn(),
  getPushState: vi.fn(),
  readReceipt: vi.fn(),
  enablePush: vi.fn(),
}));

vi.mock('../../push/permission', () => ({
  pushSupport: push.pushSupport,
  permissionState: push.permissionState,
  requestPermission: push.requestPermission,
}));
vi.mock('../../push/standalone', () => ({ isIos: push.isIos, isStandalone: push.isStandalone }));
vi.mock('../../push/subscribe', () => ({ currentSubscription: push.currentSubscription }));
vi.mock('../../push/receipt', () => ({ readReceipt: push.readReceipt }));
vi.mock('../../api/endpoints', () => ({ getVapidKey: push.getVapidKey, getPushState: push.getPushState, saveSubscription: vi.fn() }));
vi.mock('../../push/sync', () => ({ enablePush: push.enablePush }));

function device(o: { ios: boolean; standalone: boolean; permission: string }) {
  push.isIos.mockReturnValue(o.ios);
  push.isStandalone.mockReturnValue(o.standalone);
  push.permissionState.mockReturnValue(o.permission);
  push.pushSupport.mockReturnValue({ serviceWorker: true, pushManager: !o.ios || o.standalone, notification: true, standalone: o.standalone });
}

beforeEach(() => {
  vi.clearAllMocks();
  push.enablePush.mockResolvedValue('subscribed');
  push.getPushState.mockResolvedValue({ subscribed: false, last_sent_at: null });
  push.readReceipt.mockResolvedValue(null);
});

const UTC = 'UTC';
afterEach(cleanup);

describe('PushPanel', () => {
  it('stores the subscription for this session right after the permission is granted', async () => {
    device({ ios: false, standalone: true, permission: 'default' });
    push.requestPermission.mockResolvedValue('granted');
    render(<PushPanel timeZone={UTC} />);
    fireEvent.click(screen.getByRole('button', { name: ru.push.allow }));
    await waitFor(() => expect(push.enablePush).toHaveBeenCalledWith(expect.anything(), { prompt: false }));
  });

  it('in an iPhone tab explains the install path and never asks the system', async () => {
    device({ ios: true, standalone: false, permission: 'default' });
    push.requestPermission.mockResolvedValue('needs_install');
    render(<PushPanel timeZone={UTC} />);
    expect(screen.getByText(ru.push.inTab)).toBeTruthy();
    expect(screen.getByText(ru.push.apiOff)).toBeTruthy();
    expect(screen.getByText(ru.push.installHint)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ru.push.allow }));
    await waitFor(() => expect(push.requestPermission).toHaveBeenCalled());
    expect(screen.getByText(ru.push.permissions.default)).toBeTruthy();
  });

  it('asks for permission in the installed app and offers the subscription once granted', async () => {
    device({ ios: true, standalone: true, permission: 'default' });
    push.requestPermission.mockResolvedValue('granted');
    render(<PushPanel timeZone={UTC} />);
    expect(screen.getByText(ru.push.installed)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ru.push.allow }));
    expect(await screen.findByText(ru.push.permissions.granted)).toBeTruthy();
    expect(screen.getByRole('button', { name: ru.push.subscribe })).toBeTruthy();
  });

  it('subscribes this device, then shows the server state and the JSON for the manual test push', async () => {
    device({ ios: false, standalone: true, permission: 'granted' });
    push.currentSubscription.mockResolvedValue({ endpoint: 'https://push.example/abc', keys: { p256dh: 'p', auth: 'a' } });
    render(<PushPanel timeZone={UTC} />);
    expect(await screen.findByText(ru.push.serverOff)).toBeTruthy();

    push.getPushState.mockResolvedValue({ subscribed: true, last_sent_at: null });
    fireEvent.click(screen.getByRole('button', { name: ru.push.subscribe }));
    expect(await screen.findByText(/push\.example\/abc/)).toBeTruthy();
    expect(push.enablePush).toHaveBeenCalledWith(expect.anything(), { prompt: false });
    expect(await screen.findByText(ru.push.serverOn)).toBeTruthy();
  });

  it('says so when the server has no VAPID key in this environment', async () => {
    device({ ios: false, standalone: true, permission: 'granted' });
    push.enablePush.mockResolvedValue('no_vapid');
    render(<PushPanel timeZone={UTC} />);
    fireEvent.click(screen.getByRole('button', { name: ru.push.subscribe }));
    expect(await screen.findByText(ru.push.noVapid)).toBeTruthy();
    expect(push.currentSubscription).not.toHaveBeenCalled();
  });

  // tech.md §17 slice 4: the profile shows when the last push reached this device.
  it('shows when the server last sent a push and when this device last got one', async () => {
    device({ ios: false, standalone: true, permission: 'granted' });
    push.getPushState.mockResolvedValue({ subscribed: true, last_sent_at: '2026-09-23T18:15:02Z' });
    push.readReceipt.mockResolvedValue(Date.parse('2026-09-23T18:15:04Z'));
    render(<PushPanel timeZone={UTC} />);
    expect(await screen.findAllByText('23.09 18:15')).toHaveLength(2);
    expect(screen.getByText(ru.push.lastSent)).toBeTruthy();
    expect(screen.getByText(ru.push.lastReceived)).toBeTruthy();
  });

  it('says a push never came yet and stays useful when the server is unreachable', async () => {
    device({ ios: false, standalone: true, permission: 'granted' });
    push.getPushState.mockRejectedValue(new Error('offline'));
    render(<PushPanel timeZone={UTC} />);
    expect(await screen.findByText(ru.push.never)).toBeTruthy();
    expect(screen.queryByText(ru.push.lastSent)).toBeNull();
  });

  it('turns the allow button off when the browser denied notifications', () => {
    device({ ios: false, standalone: false, permission: 'denied' });
    render(<PushPanel timeZone={UTC} />);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: ru.push.allow }).disabled).toBe(true);
  });
});
