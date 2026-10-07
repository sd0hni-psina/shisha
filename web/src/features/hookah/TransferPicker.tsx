import { useEffect, useState } from 'react';

import { getHallState } from '../../api/endpoints';
import type { HallObject, Hookah } from '../../api/types';
import { ru } from '../../i18n/ru';
import { useHallStore } from '../../store/hall';
import { useMeStore } from '../../store/me';
import { selectHall, selectHookahs, selectObjects } from '../../store/selectors';
import { Button, Spinner } from '../../ui';
import { objectName } from '../hall/format';
import styles from './ObjectSheet.module.css';

const t = ru.hookah;

export type TransferTarget = { id: string; name: string };

type Loaded = { state: 'ready' | 'failed'; free: HallObject[] };

/** Tables and bar seats without a live hookah; a partition never takes one. */
function freeObjects(objects: HallObject[], hookahs: Hookah[], except: string): HallObject[] {
  const busy = new Set(hookahs.map((h) => h.object_id));
  return objects
    .filter((o) => o.kind !== 'partition' && o.id !== except && !busy.has(o.id))
    .sort((a, b) => a.label.localeCompare(b.label, 'ru', { numeric: true }));
}

type Props = { hallName: string; from: string; busy: string | null; offline: boolean; onPick: (to: TransferTarget) => void };

/**
 * The transfer picker of tech.md §12 v6: free places of this hall from the store, then of the other
 * halls from GET /halls/{id}/state.
 */
export function TransferPicker({ hallName, from, busy, offline, onPick }: Props) {
  const hall = useHallStore(selectHall);
  const objects = useHallStore(selectObjects);
  const hookahs = useHallStore(selectHookahs);
  const halls = useMeStore((s) => s.me?.halls);
  // Answers of the other halls by id; a hall without one is still loading.
  const [loaded, setLoaded] = useState<Record<string, Loaded>>({});
  const others = (halls ?? []).filter((h) => h.id !== hall?.id);
  const otherIds = others.map((h) => h.id).join(',');

  useEffect(() => {
    const abort = new AbortController();
    for (const id of otherIds === '' ? [] : otherIds.split(',')) {
      getHallState(id, abort.signal).then(
        (state) => setLoaded((all) => ({ ...all, [id]: { state: 'ready', free: freeObjects(state.objects, state.hookahs, from) } })),
        () => {
          if (!abort.signal.aborted) {
            setLoaded((all) => ({ ...all, [id]: { state: 'failed', free: [] } }));
          }
        },
      );
    }
    return () => abort.abort();
  }, [otherIds, from]);

  const group = (key: string, title: string, free: HallObject[], state: Loaded['state'] | 'loading' = 'ready') => (
    <section key={key} className={styles.stack}>
      <h3 className={styles.heading}>{title}</h3>
      {state === 'loading' && <Spinner />}
      {state === 'failed' && <p className={styles.hint}>{t.transferFailed}</p>}
      {state === 'ready' && free.length === 0 && <p className={styles.hint}>{t.transferNone}</p>}
      {state === 'ready' && free.length > 0 && (
        <div className={styles.places}>
          {free.map((o) => (
            <Button
              key={o.id}
              title={o.label}
              onClick={() => onPick({ id: o.id, name: objectName(o) })}
              variant="sec"
              size="sm"
              loading={busy === o.id}
              disabled={offline || (busy !== null && busy !== o.id)}
            />
          ))}
        </div>
      )}
    </section>
  );

  return (
    <div className={styles.stack}>
      <p className={styles.hint}>{t.transferHint}</p>
      {group('here', hallName, freeObjects(objects, hookahs, from))}
      {others.map((h) => group(h.id, h.name, loaded[h.id]?.free ?? [], loaded[h.id]?.state ?? 'loading'))}
    </div>
  );
}
