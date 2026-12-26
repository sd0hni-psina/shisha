import { request } from './client';
import type {
  AccountSession,
  EventKind,
  EventState,
  FinishInput,
  Hall,
  HallInput,
  HallObject,
  HallState,
  Hookah,
  HookahState,
  JoinCode,
  JoinSession,
  LayoutInput,
  Me,
  ObjectInput,
  ObjectKind,
  ObjectPatch,
  MergeInput,
  Plan,
  PlanStep,
  PushState,
  PushSubscriptionInput,
  Role,
  ServiceEvent,
  Shape,
  Shift,
  Staff,
  StaffPatch,
  StaffSession,
  StartHookahInput,
  TableStatus,
  Theme,
  TransferInput,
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
    confirmed: bool(o, 'confirmed', 'staff'),
    merged_into: nullableStr(o, 'merged_into', 'staff'),
    merged_into_name: nullableStr(o, 'merged_into_name', 'staff'),
    on_shift: bool(o, 'on_shift', 'staff'),
    shift_started_at: nullableStr(o, 'shift_started_at', 'staff'),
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

function nullableStr(o: Obj, key: string, path: string): string | null {
  const v = o[key];
  if (v === null) {
    return null;
  }
  if (typeof v !== 'string') {
    throw new DecodeError(`${path}.${key}`);
  }
  return v;
}

function list<T>(o: Obj, key: string, path: string, decode: (u: unknown, path: string) => T): T[] {
  const v = o[key];
  if (!Array.isArray(v)) {
    throw new DecodeError(`${path}.${key}`);
  }
  return v.map((item, i) => decode(item, `${path}.${key}[${i}]`));
}

export const EVENT_KINDS: readonly EventKind[] = ['check', 'shake', 'replace', 'bowl', 'expire', 'custom'];
const EVENT_STATES: readonly EventState[] = ['pending', 'due', 'confirmed', 'missed', 'cancelled'];
const HOOKAH_STATES: readonly HookahState[] = ['active', 'expired', 'finished'];
export const STATUSES: readonly TableStatus[] = ['free', 'green', 'yellow', 'red'];

/** Strict decoder of ServiceEvent (tech.md §11): nullable fields are null, never missing. */
export function decodeServiceEvent(u: unknown, path = 'event'): ServiceEvent {
  const o = obj(u, path);
  return {
    id: str(o, 'id', path),
    hookah_id: str(o, 'hookah_id', path),
    seq: int(o, 'seq', path),
    kind: oneOf(o, 'kind', EVENT_KINDS, path),
    title: str(o, 'title', path),
    due_at: str(o, 'due_at', path),
    state: oneOf(o, 'state', EVENT_STATES, path),
    claimed_by: nullableStr(o, 'claimed_by', path),
    claimed_by_name: nullableStr(o, 'claimed_by_name', path),
    claimed_at: nullableStr(o, 'claimed_at', path),
    confirmed_by: nullableStr(o, 'confirmed_by', path),
    confirmed_by_name: nullableStr(o, 'confirmed_by_name', path),
    confirmed_at: nullableStr(o, 'confirmed_at', path),
    confirmed_early: bool(o, 'confirmed_early', path),
  };
}

/** Strict decoder of Hookah (tech.md §11 v6), the answer of the hookah endpoints. */
export function decodeHookah(u: unknown, path = 'hookah'): Hookah {
  const o = obj(u, path);
  return {
    id: str(o, 'id', path),
    object_id: str(o, 'object_id', path),
    hall_id: str(o, 'hall_id', path),
    state: oneOf(o, 'state', HOOKAH_STATES, path),
    started_at: str(o, 'started_at', path),
    expires_at: str(o, 'expires_at', path),
    finished_at: nullableStr(o, 'finished_at', path),
    started_by: str(o, 'started_by', path),
    started_by_name: str(o, 'started_by_name', path),
    started_offset_sec: int(o, 'started_offset_sec', path),
    status: oneOf(o, 'status', STATUSES, path),
    warn_before_sec: int(o, 'warn_before_sec', path),
    grace_sec: int(o, 'grace_sec', path),
    events: list(o, 'events', path, decodeServiceEvent),
  };
}

function decodePlanStep(u: unknown, path: string): PlanStep {
  const o = obj(u, path);
  const step: PlanStep = {
    kind: oneOf(o, 'kind', EVENT_KINDS, path),
    title: str(o, 'title', path),
    offset_sec: int(o, 'offset_sec', path),
  };
  if (o.repeat_every_sec !== undefined) {
    step.repeat_every_sec = int(o, 'repeat_every_sec', path);
  }
  return step;
}

/** Strict decoder of Plan (tech.md §11): repeat_every_sec is absent on a step that does not repeat. */
export function decodePlan(u: unknown, path = 'plan'): Plan {
  const o = obj(u, path);
  return {
    version: int(o, 'version', path),
    steps: list(o, 'steps', path, decodePlanStep),
    warn_before_sec: int(o, 'warn_before_sec', path),
    grace_sec: int(o, 'grace_sec', path),
    missed_after_sec: int(o, 'missed_after_sec', path),
    escalate_after_sec: int(o, 'escalate_after_sec', path),
    push_repeat_sec: int(o, 'push_repeat_sec', path),
    push_max_attempts: int(o, 'push_max_attempts', path),
  };
}

function decodeStaffOnline(u: unknown, path: string): HallState['staff_online'][number] {
  const o = obj(u, path);
  return { id: str(o, 'id', path), display_name: str(o, 'display_name', path) };
}

/** Strict decoder of HallState (tech.md §11): GET /halls/{id}/state and the data of state.snapshot. */
export function decodeHallState(u: unknown, path = 'state'): HallState {
  const o = obj(u, path);
  return {
    server_time: str(o, 'server_time', path),
    hall: decodeHall(o.hall, `${path}.hall`),
    plan: decodePlan(o.plan, `${path}.plan`),
    objects: decodeHallObjects(o.objects, `${path}.objects`),
    hookahs: list(o, 'hookahs', path, decodeHookah),
    staff_online: list(o, 'staff_online', path, decodeStaffOnline),
  };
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

/** Strict decoder of PushState (tech.md §11 v7): last_sent_at is null until a push went out, never missing. */
export function decodePushState(u: unknown): PushState {
  const o = obj(u, 'push_state');
  return { subscribed: bool(o, 'subscribed', 'push_state'), last_sent_at: nullableStr(o, 'last_sent_at', 'push_state') };
}

/** Whether this session has a live subscription and when the push service last took a push for it. */
export function getPushState(signal?: AbortSignal): Promise<PushState> {
  return request('/push/subscriptions/current', { signal }, decodePushState);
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

// Hookahs (tech.md §8 v6): every role.

/**
 * Starts a hookah. The caller keeps key for retries after a network error, so a retry never starts
 * a second one. body.started_offset_sec backdates the start (tech.md §7 v13, P8), "Сейчас" when absent.
 */
export function startHookah(objectId: string, key: string, body: StartHookahInput = {}): Promise<Hookah> {
  return request(`/objects/${encodeURIComponent(objectId)}/hookah`, { method: 'POST', body, headers: { 'Idempotency-Key': key } }, (u) =>
    decodeHookah(u),
  );
}

export function transferHookah(hookahId: string, body: TransferInput): Promise<Hookah> {
  return request(`/hookahs/${encodeURIComponent(hookahId)}/transfer`, { method: 'POST', body }, (u) => decodeHookah(u));
}

export function finishHookah(hookahId: string, body: FinishInput): Promise<Hookah> {
  return request(`/hookahs/${encodeURIComponent(hookahId)}/finish`, { method: 'POST', body }, (u) => decodeHookah(u));
}

// Tasks (tech.md §8 v7): every role, no body.

/** «Беру»: the first taker stays; a taken or confirmed task answers as it stands. */
export function claimEvent(eventId: string): Promise<ServiceEvent> {
  return request(`/service-events/${encodeURIComponent(eventId)}/claim`, { method: 'POST' }, (u) => decodeServiceEvent(u));
}

/** «Выполнено»: a confirmed task answers as it stands, so a retry and the loser of a race get the same. */
export function confirmEvent(eventId: string): Promise<ServiceEvent> {
  return request(`/service-events/${encodeURIComponent(eventId)}/confirm`, { method: 'POST' }, (u) => decodeServiceEvent(u));
}

/** State of a hall by REST, for the transfer picker of another hall; the own hall comes over WS. */
export function getHallState(hallId: string, signal?: AbortSignal): Promise<HallState> {
  return request(`/halls/${encodeURIComponent(hallId)}/state`, { signal }, (u) => decodeHallState(u));
}

// Settings (tech.md §8 v8): owner and admin; the code rotation is the owner's.

export function getPlan(signal?: AbortSignal): Promise<Plan> {
  return request('/venues/current/service-plan', { signal }, (u) => decodePlan(u));
}

/** Saves the plan; the answer is the plan as stored, titles trimmed. plan_invalid names the reason and the field. */
export function savePlan(plan: Plan): Promise<Plan> {
  return request('/venues/current/service-plan', { method: 'PUT', body: plan }, (u) => decodePlan(u));
}

/** Strict decoder of GET /venues/current/staff. */
export function decodeStaffList(u: unknown): Staff[] {
  if (!Array.isArray(u)) {
    throw new DecodeError('staff');
  }
  return u.map((s) => decodeStaff(s));
}

export function getStaff(signal?: AbortSignal): Promise<Staff[]> {
  return request('/venues/current/staff', { signal }, decodeStaffList);
}

export function patchStaff(staffId: string, patch: StaffPatch): Promise<Staff> {
  return request(`/staff/${encodeURIComponent(staffId)}`, { method: 'PATCH', body: patch }, decodeStaff);
}

/** Strict decoder of POST /venues/current/rotate-code (tech.md §11 v4). */
export function decodeJoinCode(u: unknown): JoinCode {
  return { join_code: str(obj(u, 'join_code'), 'join_code', 'join_code') };
}

export function rotateCode(): Promise<JoinCode> {
  return request('/venues/current/rotate-code', { method: 'POST' }, decodeJoinCode);
}

// Staff identity (tech.md §8 v13, P10): owner and admin.

export function confirmStaff(staffId: string): Promise<Staff> {
  return request(`/staff/${encodeURIComponent(staffId)}/confirm`, { method: 'POST' }, decodeStaff);
}

export function mergeStaff(staffId: string, body: MergeInput): Promise<Staff> {
  return request(`/staff/${encodeURIComponent(staffId)}/merge`, { method: 'POST', body }, decodeStaff);
}

/** Strict decoder of StaffSession (tech.md §11 v13, T6): one device, no refresh token hash. */
function decodeStaffSession(u: unknown, path: string): StaffSession {
  const o = obj(u, path);
  return {
    id: str(o, 'id', path),
    user_agent: nullableStr(o, 'user_agent', path),
    created_at: str(o, 'created_at', path),
    last_seen_at: str(o, 'last_seen_at', path),
  };
}

export function getStaffSessions(staffId: string, signal?: AbortSignal): Promise<StaffSession[]> {
  return request(`/staff/${encodeURIComponent(staffId)}/sessions`, { signal }, (u) => {
    if (!Array.isArray(u)) {
      throw new DecodeError('sessions');
    }
    return u.map((s, i) => decodeStaffSession(s, `sessions[${i}]`));
  });
}

export function revokeStaffSessions(staffId: string): Promise<void> {
  return request(`/staff/${encodeURIComponent(staffId)}/sessions/revoke`, { method: 'POST' }, none);
}

// Shifts (tech.md §8 v13, P2).

/** Strict decoder of Shift (tech.md §11 v13). */
function decodeShift(u: unknown): Shift {
  const o = obj(u, 'shift');
  return {
    id: str(o, 'id', 'shift'),
    staff_id: str(o, 'staff_id', 'shift'),
    started_at: str(o, 'started_at', 'shift'),
    ended_at: nullableStr(o, 'ended_at', 'shift'),
    ended_by: nullableStr(o, 'ended_by', 'shift'),
  };
}

/** Starts the caller's own shift, idempotently: an already-open one comes back as is. */
export function startShift(): Promise<Shift> {
  return request('/shifts/start', { method: 'POST' }, decodeShift);
}

/** Ends the caller's own shift and drops every claim it was holding. */
export function endShift(): Promise<Shift> {
  return request('/shifts/end', { method: 'POST' }, decodeShift);
}

/** Force-closes staffId's forgotten shift; owner and admin only. */
export function forceEndShift(staffId: string): Promise<Shift> {
  return request(`/staff/${encodeURIComponent(staffId)}/shift/end`, { method: 'POST' }, decodeShift);
}
