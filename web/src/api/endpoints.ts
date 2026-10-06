import { request } from './client';
import type {
  AccountSession,
  Hall,
  HallInput,
  HallObject,
  JoinSession,
  LayoutInput,
  Me,
  ObjectInput,
  ObjectKind,
  ObjectPatch,
  PushSubscriptionInput,
  Role,
  Shape,
  Staff,
  Theme,
  Venue,
} from './types';

/** The response does not match tech.md §11; the message names the first field that broke. */
export class DecodeError extends Error {
  constructor(path: string) {
    super(`response does not match the contract at ${path}`);
    this.name = 'DecodeError';
  }
}

type Obj = Record<string, unknown>;

function obj(u: unknown, path: string): Obj {
  if (typeof u !== 'object' || u === null || Array.isArray(u)) {
    throw new DecodeError(path);
  }
  return u as Obj;
}

function str(o: Obj, key: string, path: string): string {
  const v = o[key];
  if (typeof v !== 'string') {
    throw new DecodeError(`${path}.${key}`);
  }
  return v;
}

function int(o: Obj, key: string, path: string): number {
  const v = o[key];
  if (typeof v !== 'number' || !Number.isInteger(v)) {
    throw new DecodeError(`${path}.${key}`);
  }
  return v;
}

function bool(o: Obj, key: string, path: string): boolean {
  const v = o[key];
  if (typeof v !== 'boolean') {
    throw new DecodeError(`${path}.${key}`);
  }
  return v;
}

function oneOf<T extends string>(o: Obj, key: string, allowed: readonly T[], path: string): T {
  const v = o[key];
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) {
    throw new DecodeError(`${path}.${key}`);
  }
  return v as T;
}

const ROLES: readonly Role[] = ['owner', 'admin', 'master'];
const THEMES: readonly Theme[] = ['dark', 'light'];

export function decodeStaff(u: unknown): Staff {
  const o = obj(u, 'staff');
  return {
    id: str(o, 'id', 'staff'),
    venue_id: str(o, 'venue_id', 'staff'),
    display_name: str(o, 'display_name', 'staff'),
    role: oneOf(o, 'role', ROLES, 'staff'),
    theme: oneOf(o, 'theme', THEMES, 'staff'),
    blocked: bool(o, 'blocked', 'staff'),
  };
}

function decodeVenue(u: unknown): Venue {
  const o = obj(u, 'venue');
  return {
    id: str(o, 'id', 'venue'),
    name: str(o, 'name', 'venue'),
    join_code: str(o, 'join_code', 'venue'),
    timezone: str(o, 'timezone', 'venue'),
  };
}

function halls(o: Obj, path: string): Hall[] {
  if (!Array.isArray(o.halls)) {
    throw new DecodeError(`${path}.halls`);
  }
  return o.halls.map((h, i) => decodeHall(h, `halls[${i}]`));
}

/** Strict decoder of Hall (tech.md §11), the answer of POST and PATCH /halls. */
export function decodeHall(u: unknown, path = 'hall'): Hall {
  const o = obj(u, path);
  return {
    id: str(o, 'id', path),
    venue_id: str(o, 'venue_id', path),
    name: str(o, 'name', path),
    field_w: int(o, 'field_w', path),
    field_h: int(o, 'field_h', path),
    sort_order: int(o, 'sort_order', path),
  };
}

/** Strict decoder of GET /me (tech.md §11 Me): every field present, enums within their lists. */
export function decodeMe(u: unknown): Me {
  const o = obj(u, 'me');
  return { staff: decodeStaff(o.staff), venue: decodeVenue(o.venue), halls: halls(o, 'me') };
}

function token(o: Obj, path: string): string {
  const v = str(o, 'access_token', path);
  if (v === '') {
    throw new DecodeError(`${path}.access_token`);
  }
  return v;
}

/** Strict decoder of POST /auth/register and POST /auth/login (tech.md §11 v4 AccountSession). */
export function decodeAccountSession(u: unknown): AccountSession {
  const o = obj(u, 'session');
  return { access_token: token(o, 'session'), venue: decodeVenue(o.venue) };
}

/** Strict decoder of POST /join (tech.md §11 v4 JoinSession). */
export function decodeJoinSession(u: unknown): JoinSession {
  const o = obj(u, 'join');
  return { access_token: token(o, 'join'), venue: decodeVenue(o.venue), halls: halls(o, 'join') };
}

const KINDS: readonly ObjectKind[] = ['table', 'bar_seat', 'partition'];
const SHAPES: readonly Shape[] = ['rect', 'circle'];

/** Strict decoder of HallObject (tech.md §11), the answer of the object endpoints. */
export function decodeHallObject(u: unknown, path = 'object'): HallObject {
  const o = obj(u, path);
  return {
    id: str(o, 'id', path),
    hall_id: str(o, 'hall_id', path),
    kind: oneOf(o, 'kind', KINDS, path),
    label: str(o, 'label', path),
    shape: oneOf(o, 'shape', SHAPES, path),
    x: int(o, 'x', path),
    y: int(o, 'y', path),
    w: int(o, 'w', path),
    h: int(o, 'h', path),
    rotation: int(o, 'rotation', path),
    seats: int(o, 'seats', path),
  };
}

/** Strict decoder of a HallObject list: the answer of PUT /halls/{id}/layout and layout.updated objects. */
export function decodeHallObjects(u: unknown, path = 'objects'): HallObject[] {
  if (!Array.isArray(u)) {
    throw new DecodeError(path);
  }
  return u.map((o, i) => decodeHallObject(o, `${path}[${i}]`));
}

const none = (): void => undefined;

export function getMe(signal?: AbortSignal): Promise<Me> {
  return request('/me', { signal }, decodeMe);
}

export function patchMe(patch: { theme?: Theme }): Promise<Staff> {
  return request('/me', { method: 'PATCH', body: patch }, decodeStaff);
}

export function register(body: { email: string; password: string; display_name: string; venue_name: string }): Promise<AccountSession> {
  return request('/auth/register', { method: 'POST', body }, decodeAccountSession);
}

export function login(body: { email: string; password: string }): Promise<AccountSession> {
  return request('/auth/login', { method: 'POST', body }, decodeAccountSession);
}

export function logout(): Promise<void> {
  return request('/auth/logout', { method: 'POST' }, none);
}

export function join(body: { code: string; display_name: string; device_id: string }): Promise<JoinSession> {
  return request('/join', { method: 'POST', body }, decodeJoinSession);
}

export function saveSubscription(body: PushSubscriptionInput): Promise<void> {
  return request('/push/subscriptions', { method: 'POST', body }, none);
}

export function deleteSubscription(endpoint: string): Promise<void> {
  return request('/push/subscriptions', { method: 'DELETE', body: { endpoint } }, none);
}

/** Public VAPID key (tech.md §8 v3); empty when the server sends no real pushes in this environment. */
export function getVapidKey(): Promise<{ public_key: string }> {
  return request('/push/vapid-key', {}, (u) => ({ public_key: str(obj(u, 'vapid'), 'public_key', 'vapid') }));
}

// Layout (tech.md §8 v5): owner and admin only.

export function createHall(body: HallInput): Promise<Hall> {
  return request('/halls', { method: 'POST', body }, (u) => decodeHall(u));
}

export function updateHall(hallId: string, patch: Partial<HallInput>): Promise<Hall> {
  return request(`/halls/${encodeURIComponent(hallId)}`, { method: 'PATCH', body: patch }, (u) => decodeHall(u));
}

export function deleteHall(hallId: string): Promise<void> {
  return request(`/halls/${encodeURIComponent(hallId)}`, { method: 'DELETE' }, none);
}

export function createObject(hallId: string, body: ObjectInput): Promise<HallObject> {
  return request(`/halls/${encodeURIComponent(hallId)}/objects`, { method: 'POST', body }, (u) => decodeHallObject(u));
}

export function updateObject(objectId: string, patch: ObjectPatch): Promise<HallObject> {
  return request(`/objects/${encodeURIComponent(objectId)}`, { method: 'PATCH', body: patch }, (u) => decodeHallObject(u));
}

export function deleteObject(objectId: string): Promise<void> {
  return request(`/objects/${encodeURIComponent(objectId)}`, { method: 'DELETE' }, none);
}

export function placeObjects(hallId: string, body: LayoutInput): Promise<HallObject[]> {
  return request(`/halls/${encodeURIComponent(hallId)}/layout`, { method: 'PUT', body }, (u) => decodeHallObjects(u));
}
