/**
 * Expiry of an access token in epoch milliseconds, read from its exp claim, or null when the token is
 * not a readable JWT. The signature is not checked: the server does that, the client only plans the
 * refresh before the WS reconnects with a dead token (tech.md §8 v4).
 */
export function tokenExpiresAt(token: string): number | null {
  const payload = token.split('.')[1];
  if (payload === undefined || payload === '' || !/^[A-Za-z0-9_-]+$/.test(payload)) {
    return null;
  }
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    const claims: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof claims !== 'object' || claims === null || !('exp' in claims)) {
      return null;
    }
    const exp = claims.exp;
    return typeof exp === 'number' && Number.isFinite(exp) ? exp * 1000 : null;
  } catch {
    return null;
  }
}
