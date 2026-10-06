import { createContext } from 'react';

/**
 * What HallMap tells every ObjectShape without widening its public props (tech.md §12 v3 note):
 * the current scale and which objects overlap.
 */
export type MapContextValue = { unitPx: number; warnIds: ReadonlySet<string> };

export const MapContext = createContext<MapContextValue>({ unitPx: 1, warnIds: new Set() });
