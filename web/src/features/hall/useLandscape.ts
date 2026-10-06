import { useSyncExternalStore } from 'react';

// tech.md §12: portrait and landscape are one page, switched by this media query, not by a route.
const QUERY = '(orientation: landscape)';

function media(): MediaQueryList | null {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(QUERY) : null;
}

function subscribe(onChange: () => void): () => void {
  const m = media();
  if (m === null) {
    return () => undefined;
  }
  m.addEventListener('change', onChange);
  return () => m.removeEventListener('change', onChange);
}

const landscapeNow = () => media()?.matches ?? false;

/** True while the phone lies on its side. The store and the socket do not care: only the layout changes. */
export function useLandscape(): boolean {
  return useSyncExternalStore(subscribe, landscapeNow, () => false);
}
