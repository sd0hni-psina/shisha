import { describe, expect, it } from 'vitest';

import { tokenExpiresAt } from './token';

const b64url = (v: unknown) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(v))))
    .replace(/=+$/, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
const jwt = (claims: unknown) => `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(claims)}.sig`;

describe('tokenExpiresAt', () => {
  it('reads exp in milliseconds', () => {
    expect(tokenExpiresAt(jwt({ sub: 's', venue_id: 'Кальянная', exp: 1_790_000_000 }))).toBe(1_790_000_000_000);
  });

  it.each([
    ['a token without exp', jwt({ sub: 's' })],
    ['a string exp', jwt({ exp: '1790000000' })],
    ['a payload that is not JSON', 'a.bm90LWpzb24.c'],
    ['a payload with foreign characters', 'a.e30=.c'],
    ['an opaque string', 'not-a-jwt'],
    ['an empty string', ''],
  ])('is null for %s', (_name, token) => {
    expect(tokenExpiresAt(token)).toBeNull();
  });
});
