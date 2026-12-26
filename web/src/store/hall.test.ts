import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import meFixture from '../../../contracts/fixtures/me.json';
import wsFixture from '../../../contracts/fixtures/ws_events.json';
import type { Me } from '../api/types';
import type { ServerEnvelope } from '../ws/envelope';
import { useHallStore } from './hall';
import { useMeStore } from './me';

const socket = vi.hoisted(() => ({ onEnvelope: undefined as ((env: unknown) => void) | undefined }));
vi.mock('../ws/client', async (original) => ({
  ...(await original<typeof import('../ws/client')>()),
  WsClient: class {
    constructor(opts: { onEnvelope: (env: unknown) => void }) {
      socket.onEnvelope = opts.onEnvelope;
    }
    start() {}
    stop() {}
    resubscribe() {}
  },
}));

const me = (meFixture as { response: Me }).response;
const envelope = (type: ServerEnvelope['type']) => {
  const found = wsFixture.envelopes.find((e) => e.direction === 'server_to_client' && e.envelope.type === type);
  if (found === undefined) {
    throw new Error(`no ${type} in the fixture`);
  }
  return found.envelope as unknown as ServerEnvelope;
};

const refresh = vi.fn(() => Promise.resolve());

beforeEach(() => {
  useMeStore.setState({ status: 'ready', me, error: null, refresh });
  useHallStore.getState().startHall('hall');
});
afterEach(() => {
  useHallStore.getState().stopHall();
  refresh.mockClear();
});

// tech.md §9 v14: which messages make the client read GET /me again.
describe('the profile behind the hall socket', () => {
  it('follows a snapshot: a reconnect may have missed a change', () => {
    socket.onEnvelope?.(envelope('state.snapshot'));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('follows staff.updated about this member only', () => {
    const updated = envelope('staff.updated');
    socket.onEnvelope?.({ ...updated, data: { staff_id: 'someone-else' } });
    expect(refresh).not.toHaveBeenCalled();
    socket.onEnvelope?.({ ...updated, data: { staff_id: me.staff.id } });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('ignores the rest', () => {
    socket.onEnvelope?.(envelope('plan.updated'));
    expect(refresh).not.toHaveBeenCalled();
  });
});
