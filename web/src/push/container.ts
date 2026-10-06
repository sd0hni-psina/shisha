/**
 * navigator.serviceWorker, or undefined where it is missing: Firefox private windows, insecure
 * origins and some in-app browsers. Every service worker call in src/push starts here.
 */
export function serviceWorkerContainer(): ServiceWorkerContainer | undefined {
  if (typeof navigator === 'undefined') {
    return undefined;
  }
  const container = (navigator as { serviceWorker?: ServiceWorkerContainer | null }).serviceWorker;
  return container ?? undefined;
}
