import type { EventKind } from '../api/types';

// Web Push payload of tech.md §10. The service worker parses it before showing anything: a push is
// a network boundary, and a payload that breaks the one-notification-per-event rule must not be shown as is.

export type PushAction = { action: string; title: string };

export type PushData = {
  event_id: string;
  hookah_id: string;
  object_id: string;
  hall_id: string;
  kind: EventKind;
  due_at: string;
  deep_link: string;
};

export type PushPayload = {
  title: string;
  body: string;
  tag: string;
  renotify: true;
  data: PushData;
  actions?: PushAction[];
};

const EVENT_KINDS = ['check', 'shake', 'replace', 'bowl', 'expire', 'custom'] as const satisfies readonly EventKind[];

// Fails to compile when tech.md §11 grows a kind that this list does not know yet.
const everyKindListed: Exclude<EventKind, (typeof EVENT_KINDS)[number]> extends never ? true : never = true;
void everyKindListed;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Same shape as the server timestamps parsed in src/ws/clock.ts: Go marshals time.Time as RFC 3339.
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function isRecord(u: unknown): u is Record<string, unknown> {
  return typeof u === 'object' && u !== null && !Array.isArray(u);
}

function isEventKind(u: unknown): u is EventKind {
  return typeof u === 'string' && (EVENT_KINDS as readonly string[]).includes(u);
}

function isUuid(u: unknown): u is string {
  return typeof u === 'string' && UUID.test(u);
}

/** Parses `data` of a push payload, as a notification keeps it: ids, kind, due_at and the deep link. */
export function parsePushData(u: unknown): PushData | null {
  if (!isRecord(u)) {
    return null;
  }
  const { event_id, hookah_id, object_id, hall_id, kind, due_at, deep_link } = u;
  if (!isUuid(event_id) || !isUuid(hookah_id) || !isUuid(object_id) || !isUuid(hall_id)) {
    return null;
  }
  if (!isEventKind(kind) || typeof due_at !== 'string' || !RFC3339.test(due_at) || typeof deep_link !== 'string') {
    return null;
  }
  return { event_id, hookah_id, object_id, hall_id, kind, due_at, deep_link };
}

function parseActions(u: unknown): PushAction[] | null {
  if (!Array.isArray(u)) {
    return null;
  }
  const actions: PushAction[] = [];
  for (const item of u as unknown[]) {
    if (!isRecord(item) || typeof item.action !== 'string' || typeof item.title !== 'string') {
      return null;
    }
    actions.push({ action: item.action, title: item.title });
  }
  return actions;
}

/**
 * Parses a decrypted push payload. Returns null for anything outside tech.md §10, including a tag
 * other than `event-<event_id>` and renotify other than true: without them repeats pile up as a stack.
 */
export function parsePushPayload(u: unknown): PushPayload | null {
  if (!isRecord(u)) {
    return null;
  }
  const { title, body, tag, renotify } = u;
  if (typeof title !== 'string' || title === '' || typeof body !== 'string') {
    return null;
  }
  const data = parsePushData(u.data);
  if (data === null || tag !== `event-${data.event_id}` || renotify !== true) {
    return null;
  }
  const payload: PushPayload = { title, body, tag, renotify, data };
  if (u.actions !== undefined) {
    const actions = parseActions(u.actions);
    if (actions === null) {
      return null;
    }
    payload.actions = actions;
  }
  return payload;
}

/**
 * Turns `data.deep_link` into an absolute URL on the app origin. Only a relative path is accepted:
 * a notification must never open another site, whatever the payload says. Anything else opens the root.
 */
export function resolveDeepLink(deepLink: string, origin: string): string {
  let root: URL;
  try {
    root = new URL('/', origin);
  } catch {
    return '/';
  }
  // "//host" and "/\host" are protocol-relative in the URL parser, so a single leading slash is required.
  if (!deepLink.startsWith('/') || deepLink.startsWith('//') || deepLink.startsWith('/\\')) {
    return root.href;
  }
  try {
    const url = new URL(deepLink, root);
    return url.origin === root.origin ? url.href : root.href;
  } catch {
    return root.href;
  }
}
