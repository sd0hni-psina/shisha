import { request } from './client';
import type { Hall, Me, Role, Staff, Theme, Venue } from './types';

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

function decodeStaff(u: unknown): Staff {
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

function decodeHall(u: unknown, i: number): Hall {
  const path = `halls[${i}]`;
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
  if (!Array.isArray(o.halls)) {
    throw new DecodeError('me.halls');
  }
  return { staff: decodeStaff(o.staff), venue: decodeVenue(o.venue), halls: o.halls.map(decodeHall) };
}

export function getMe(signal?: AbortSignal): Promise<Me> {
  return request('/me', { signal }, decodeMe);
}

/** Public VAPID key (tech.md §8 v3); empty when the server sends no real pushes in this environment. */
export function getVapidKey(): Promise<{ public_key: string }> {
  return request('/push/vapid-key', {}, (u) => ({ public_key: str(obj(u, 'vapid'), 'public_key', 'vapid') }));
}
