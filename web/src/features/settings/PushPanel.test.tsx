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
  subscribePush: vi.fn(),
  getVapidKey: vi.fn(),
  enablePush: vi.fn(() => Promise.resolve('subscribed')),
}));

vi.mock('../../push/permission', () => ({
  pushSupport: push.pushSupport,
  permissionState: push.permissionState,
  requestPermission: push.requestPermission,
}));
vi.mock('../../push/standalone', () => ({ isIos: push.isIos, isStandalone: push.isStandalone }));
vi.mock('../../push/subscribe', () => ({
  subscribePush: push.subscribePush,
  PushUnsupportedError: class extends Error {},
}));
vi.mock('../../api/endpoints', () => ({ getVapidKey: push.getVapidKey }));
vi.mock('../../push/sync', () => ({ enablePush: push.enablePush }));

function device(o: { ios: boolean; standalone: boolean; permission: string }) {
  push.isIos.mockReturnValue(o.ios);
  push.isStandalone.mockReturnValue(o.standalone);
  push.permissionState.mockReturnValue(o.permission);
  push.pushSupport.mockReturnValue({ serviceWorker: true, pushManager: !o.ios || o.standalone, notification: true, standalone: o.standalone });
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('PushPanel', () => {
  it('stores the subscription for this session right after the permission is granted', async () => {
    device({ ios: false, standalone: true, permission: 'default' });
    push.requestPermission.mockResolvedValue('granted');
    render(<PushPanel />);
    fireEvent.click(screen.getByRole('button', { name: ru.push.allow }));
    await waitFor(() => expect(push.enablePush).toHaveBeenCalledWith(expect.anything(), { prompt: false }));
  });

  it('in an iPhone tab explains the install path and never asks the system', async () => {
    device({ ios: true, standalone: false, permission: 'default' });
    push.requestPermission.mockResolvedValue('needs_install');
    render(<PushPanel />);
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
    render(<PushPanel />);
    expect(screen.getByText(ru.push.installed)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ru.push.allow }));
    expect(await screen.findByText(ru.push.permissions.granted)).toBeTruthy();
    expect(screen.getByRole('button', { name: ru.push.subscribe })).toBeTruthy();
  });

  it('shows the subscription JSON for the manual test push', async () => {
    device({ ios: false, standalone: false, permission: 'granted' });
    push.getVapidKey.mockResolvedValue({ public_key: 'BKey' });
    push.subscribePush.mockResolvedValue({ endpoint: 'https://push.example/abc', keys: { p256dh: 'p', auth: 'a' } });
    render(<PushPanel />);
    fireEvent.click(screen.getByRole('button', { name: ru.push.subscribe }));
    expect(await screen.findByText(/push\.example\/abc/)).toBeTruthy();
    expect(push.subscribePush).toHaveBeenCalledWith('BKey');
  });

  it('says so when the server has no VAPID key in this environment', async () => {
    device({ ios: false, standalone: false, permission: 'granted' });
    push.getVapidKey.mockResolvedValue({ public_key: '' });
    render(<PushPanel />);
    fireEvent.click(screen.getByRole('button', { name: ru.push.subscribe }));
    expect(await screen.findByText(ru.push.noVapid)).toBeTruthy();
    expect(push.subscribePush).not.toHaveBeenCalled();
  });

  it('turns the allow button off when the browser denied notifications', () => {
    device({ ios: false, standalone: false, permission: 'denied' });
    render(<PushPanel />);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: ru.push.allow }).disabled).toBe(true);
  });
});
