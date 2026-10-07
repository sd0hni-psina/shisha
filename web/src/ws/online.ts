// The browser's own idea of the network (tech.md §12 v8). navigator.onLine false is certain; true only
// says an interface is up, so the hall route also watches its socket.

type Nav = { readonly onLine?: boolean };
type Win = {
  addEventListener(type: 'online' | 'offline', listener: () => void): void;
  removeEventListener(type: 'online' | 'offline', listener: () => void): void;
};

/** false only when the browser reports no network; a browser without the flag counts as online. */
export function isBrowserOnline(nav: Nav | undefined = typeof navigator === 'undefined' ? undefined : navigator): boolean {
  return nav?.onLine !== false;
}

/** Calls listener on every online and offline event; returns the function that stops it. */
export function watchBrowserOnline(listener: () => void, win: Win | undefined = typeof window === 'undefined' ? undefined : window): () => void {
  win?.addEventListener('online', listener);
  win?.addEventListener('offline', listener);
  return () => {
    win?.removeEventListener('online', listener);
    win?.removeEventListener('offline', listener);
  };
}
