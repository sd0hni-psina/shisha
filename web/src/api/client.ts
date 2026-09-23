// The access token lives only in memory (tech.md §3): a reload drops it and the refresh cookie restores it.
let accessToken: string | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}
