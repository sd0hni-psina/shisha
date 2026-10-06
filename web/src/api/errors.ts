import { ru } from '../i18n/ru';

/** The closed list of tech.md §8. Nothing else comes from the server in error.code. */
export type ErrorCode = keyof typeof ru.errors;

const CODES: ReadonlySet<string> = new Set(Object.keys(ru.errors));

export function isErrorCode(u: unknown): u is ErrorCode {
  return typeof u === 'string' && CODES.has(u);
}

/** A server answer in the unified error format of tech.md §8. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details: Record<string, unknown> | null,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The server was not reached, or a proxy answered with something that is not our JSON. */
export class NetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NetworkError';
  }
}

type ParsedError = { code: ErrorCode; message: string; details: Record<string, unknown> | null };

/** Reads {"error": {"code", "message", "details"}}; null for any other body. */
export function parseErrorBody(u: unknown): ParsedError | null {
  if (typeof u !== 'object' || u === null || !('error' in u)) {
    return null;
  }
  const e = u.error;
  if (typeof e !== 'object' || e === null || !('code' in e) || !isErrorCode(e.code)) {
    return null;
  }
  const message = 'message' in e && typeof e.message === 'string' ? e.message : '';
  const details = 'details' in e && typeof e.details === 'object' && e.details !== null ? (e.details as Record<string, unknown>) : null;
  return { code: e.code, message, details };
}

/** The text the client shows for a code; the server message is for logs only. */
export function errorText(code: ErrorCode): string {
  return ru.errors[code];
}
