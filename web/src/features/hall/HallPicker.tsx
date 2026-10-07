import { useEffect } from 'react';
import { useNavigate } from 'react-router';

import type { Hall } from '../../api/types';
import { ru } from '../../i18n/ru';
import { useMeStore } from '../../store/me';
import { storeSelectedHall } from '../../store/prefs';
import { Badge, Card, Sheet } from '../../ui';
import styles from './HallPicker.module.css';

const t = ru.hall.picker;
// One empty list for every render: a fresh [] from the selector would look like a new store state each
// time and loop the render while GET /me is still on its way.
const NO_HALLS: readonly Hall[] = [];

type Props = { open: boolean; current: string; onClose: () => void };

/**
 * The «Залы» sheet of the hall route (tech.md §12 v8). Opening it reads GET /me again, so a hall created
 * meanwhile shows up without a restart. A pick moves the route to the hall; the socket follows it.
 */
export function HallPicker({ open, current, onClose }: Props) {
  const navigate = useNavigate();
  const halls = useMeStore((s) => s.me?.halls ?? NO_HALLS);
  const load = useMeStore((s) => s.load);

  useEffect(() => {
    if (open) {
      void load();
    }
  }, [open, load]);

  const pick = (id: string) => {
    onClose();
    if (id !== current) {
      storeSelectedHall(id);
      void navigate(`/hall/${id}`);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title={t.title}>
      <div className={styles.list}>
        {halls.map((h) => (
          <Card key={h.id} onClick={() => pick(h.id)}>
            <div className={styles.hall}>
              <span className={styles.name}>{h.name}</span>
              {h.id === current ? <Badge title={t.current} tone="accent" icon="check" /> : <Badge title={t.size(h.field_w, h.field_h)} tone="neutral" icon="grid" />}
            </div>
          </Card>
        ))}
      </div>
    </Sheet>
  );
}
