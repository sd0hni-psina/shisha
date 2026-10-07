import { useState, type ReactNode } from 'react';

import { ru } from '../../i18n/ru';
import {
  AppBar,
  Badge,
  Button,
  Card,
  Chip,
  CodeInput,
  ConfirmDialog,
  Countdown,
  EmptyState,
  HallMap,
  Icon,
  ICON_NAMES,
  IconButton,
  Input,
  MiniMap,
  ObjectShape,
  Ring,
  Screen,
  SegmentedControl,
  Sheet,
  Slider,
  Spinner,
  Stat,
  Stepper,
  TabBar,
  TaskCard,
  TaskRow,
  Toast,
  ToolButton,
  applyTheme,
  currentTheme,
  zoomFactor,
  type ButtonSize,
  type ButtonVariant,
  type MapViewport,
  type Tone,
} from '../../ui';
import { MapContext } from '../../ui/mapContext';
import { serverNow } from '../../ws/clock';
import { DEMO_BADGES, DEMO_FIELD, DEMO_OBJECTS, DEMO_STATUSES } from './demoHall';
import styles from './KitchenSinkScreen.module.css';

const t = ru.kitchenSink;
const d = t.demo;

type ThemeChoice = 'dark' | 'light' | 'system';

const VARIANTS: ButtonVariant[] = ['pri', 'sec', 'dan', 'ghost', 'gdan'];
const SIZES: ButtonSize[] = ['lg', 'md', 'sm'];
const TONES: Tone[] = ['neutral', 'green', 'yellow', 'red', 'accent'];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.section}>
      <h2 className={styles.heading}>{title}</h2>
      {children}
    </section>
  );
}

const noop = () => undefined;
const iso = (ms: number) => new Date(ms).toISOString();
const STATUS_ROW = DEMO_OBJECTS.filter((o) => ['table-1', 'table-2', 'table-3', 'table-4', 'bar_seat-Б1'].includes(o.id));

/** Dev-only route (tech.md §12): every src/ui component in both themes, phone and landscape. */
export default function KitchenSinkScreen() {
  const [theme, setTheme] = useState<ThemeChoice>(() => currentTheme() ?? 'system');
  const [now] = useState(serverNow);
  const [tab, setTab] = useState(0);
  const [segment, setSegment] = useState<'hall' | 'tasks'>('hall');
  const [width, setWidth] = useState(10);
  const [rotation, setRotation] = useState(30);
  const [name, setName] = useState('');
  const [code, setCode] = useState('48');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [viewport, setViewport] = useState<MapViewport>({ x: 0, y: 0, w: DEMO_FIELD.w, h: DEMO_FIELD.h });
  const [selected, setSelected] = useState<string | undefined>('table-7');
  const [shape, setShape] = useState<'circle' | 'square' | 'rect'>('rect');
  const [objects, setObjects] = useState(DEMO_OBJECTS);

  const pickTheme = (choice: ThemeChoice) => {
    setTheme(choice);
    applyTheme(choice === 'system' ? null : choice);
  };
  const zoom = zoomFactor(viewport, DEMO_FIELD.w, DEMO_FIELD.h).toFixed(1).replace('.', ',');

  return (
    <Screen scroll>
      <AppBar title={t.title} subtitle={t.subtitle} />
      <div className={styles.grid}>
        <SegmentedControl
          options={[
            { value: 'dark', label: t.theme.dark },
            { value: 'light', label: t.theme.light },
            { value: 'system', label: t.theme.system },
          ]}
          value={theme}
          onChange={pickTheme}
        />
        <Section title={t.sections.buttons}>
          {SIZES.map((size) => (
            <div key={size} className={styles.row}>
              {VARIANTS.map((v) => (
                <Button key={v} title={`${v} ${size}`} onClick={noop} variant={v} size={size} />
              ))}
            </div>
          ))}
          <div className={styles.row}>
            <Button title={d.take} onClick={noop} variant="sec" size="md" icon="hand" />
            <Button title={d.done} onClick={noop} variant="pri" size="md" icon="check" />
            <Button title={d.save} onClick={noop} variant="pri" size="md" loading />
            <Button title={d.finish} onClick={noop} variant="dan" size="md" icon="stop" disabled />
          </div>
          <div className={styles.row}>
            <IconButton icon="settings" onClick={noop} ariaLabel="settings" />
            <IconButton icon="user" onClick={noop} ariaLabel="user active" active />
            <IconButton icon="back" onClick={noop} ariaLabel="back accent" accent />
            <IconButton icon="undo" onClick={noop} ariaLabel="undo disabled" disabled />
          </div>
        </Section>

        <Section title={t.sections.badges}>
          <div className={styles.row}>
            {TONES.map((tone) => (
              <Badge key={tone} title={tone} tone={tone} icon="clock" />
            ))}
          </div>
          <div className={styles.row}>
            <Badge title={d.online} tone="green" icon="check" />
            <Badge title={ru.ui.status.green} tone="green" icon="flame" />
            <Badge title={ru.ui.status.yellow} tone="yellow" icon="clock" />
            <Badge title={ru.ui.status.red} tone="red" icon="alert" />
            <Badge title={ru.ui.status.free} tone="neutral" />
          </div>
          <div className={styles.row}>
            <Chip title={d.zoom} icon="pinch" />
            <Chip title={d.pinchHint} icon="pinch" />
            <Chip title={d.overlap} icon="alert" warn />
          </div>
        </Section>

        <Section title={t.sections.cards}>
          <div className={styles.stack}>
            {(['free', 'green', 'yellow', 'red'] as const).map((tone) => (
              <Card key={tone} tone={tone} onClick={tone === 'red' ? noop : undefined}>
                <div className={styles.cardBody}>
                  {d.table('7')}: {ru.ui.status[tone]}
                </div>
              </Card>
            ))}
          </div>
        </Section>

        <Section title={t.sections.tasks}>
          <div className={styles.strip}>
            <TaskCard objectLabel={d.table('4')} title={d.shake} timeText={d.overdue('02:10')} tone="red" onClaim={noop} />
            <TaskCard objectLabel={d.table('8')} title={d.bowl} timeText={d.overdue('00:45')} tone="red" claimedBy={d.erlan} />
            <TaskCard objectLabel={d.table('9')} title={d.shake} timeText={d.soon('01:30')} tone="yellow" onClaim={noop} />
          </div>
          <Card>
            <TaskRow objectLabel={d.table('4')} title={d.shake} timeText="+02:10" tone="red" />
            <TaskRow objectLabel={d.table('9')} title={d.shake} timeText="01:30" tone="yellow" />
            <TaskRow objectLabel={d.check} title="20:16" timeText="" tone="green" right={<Badge title={d.done} tone="green" />} />
          </Card>
        </Section>

        <Section title={t.sections.stats}>
          <div className={styles.row}>
            <Stat value="11/25" label={d.occupied} />
            <Stat value="4" label={d.soonStat} tone="yellow" />
            <Stat value="2" label={d.lateStat} tone="red" />
          </div>
        </Section>

        <Section title={t.sections.timer}>
          <Card tone="green">
            <div className={styles.timer}>
              <Ring progress={0.62} centerText="42:10" centerHint={d.ringHint} tone="green" />
              <div className={styles.row}>
                <Badge title={d.started} tone="accent" icon="clock" />
                <Badge title={d.startedBy} tone="accent" icon="user" />
              </div>
              <div className={styles.row}>
                <Countdown target={iso(now + 42 * 60_000)} mode="down" tone="green" />
                <Countdown target={iso(now - 72_000)} mode="down" tone="red" />
                <Countdown target={iso(now + 40 * 60_000)} from={iso(now - 38 * 60_000)} mode="up" />
              </div>
            </div>
          </Card>
        </Section>

        <Section title={t.sections.portrait}>
          <div className={styles.phone}>
            <AppBar title={d.hall} subtitle={d.venue} badge={<Badge title={d.online} tone="green" icon="check" />} onTitleClick={noop} />
            <span className={styles.label}>{d.attention}</span>
            <div className={styles.strip}>
              <TaskCard objectLabel={d.table('4')} title={d.shake} timeText={d.overdue('02:10')} tone="red" onClaim={noop} onClick={noop} />
              <TaskCard objectLabel={d.table('9')} title={d.shake} timeText={d.soon('01:30')} tone="yellow" onClaim={noop} claimDisabled onClick={noop} />
            </div>
            <div className={styles.map}>
              <HallMap
                objects={DEMO_OBJECTS}
                statuses={DEMO_STATUSES}
                badges={DEMO_BADGES}
                fieldW={DEMO_FIELD.w}
                fieldH={DEMO_FIELD.h}
                onObjectTap={noop}
                onViewportChange={setViewport}
              />
              <span className={styles.chipCorner}>
                <Chip title={`×${zoom}`} icon="pinch" />
              </span>
              <span className={styles.miniCorner}>
                <MiniMap objects={DEMO_OBJECTS} fieldW={DEMO_FIELD.w} fieldH={DEMO_FIELD.h} viewport={viewport} />
              </span>
            </div>
            <TabBar
              items={[
                { icon: 'grid', title: d.hall_tab },
                { icon: 'list', title: d.tasks_tab, badge: 3 },
              ]}
              value={tab}
              onChange={setTab}
            />
          </div>
        </Section>

        <Section title={t.sections.landscape}>
          <div className={styles.landscape}>
            <div className={styles.map}>
              <HallMap objects={DEMO_OBJECTS} statuses={DEMO_STATUSES} badges={DEMO_BADGES} fieldW={DEMO_FIELD.w} fieldH={DEMO_FIELD.h} fit onObjectTap={noop} />
              <span className={styles.chipCorner}>
                <Chip title={d.wholeField} icon="pinch" />
              </span>
            </div>
            <div className={styles.side}>
              <SegmentedControl
                options={[
                  { value: 'hall', label: d.hall_tab, icon: 'grid' },
                  { value: 'tasks', label: d.tasks_tab, icon: 'list' },
                ]}
                value={segment}
                onChange={setSegment}
              />
              <div className={styles.row}>
                <Stat value="11/25" label={d.occupied} />
                <Stat value="4" label={d.soonStat} tone="yellow" />
                <Stat value="2" label={d.lateStat} tone="red" />
              </div>
              <Card>
                <TaskRow objectLabel={d.table('4')} title={d.shake} timeText="+02:10" tone="red" onClick={noop} />
                <TaskRow objectLabel={d.table('8')} title={d.bowl} timeText="+00:45" tone="red" onClick={noop} />
                <TaskRow objectLabel={d.table('9')} title={d.shake} timeText="01:30" tone="yellow" onClick={noop} />
              </Card>
            </div>
          </div>
        </Section>

        <Section title={t.sections.editor}>
          <div className={styles.editorMap}>
            <HallMap
              objects={objects}
              statuses={{}}
              fieldW={DEMO_FIELD.w}
              fieldH={DEMO_FIELD.h}
              editable
              selectedId={selected}
              warnIds={['table-12', 'table-13']}
              onObjectTap={setSelected}
              onBackgroundTap={() => setSelected(undefined)}
              onObjectMove={(id, x, y) => setObjects((list) => list.map((o) => (o.id === id ? { ...o, x, y } : o)))}
              onObjectResize={(id, r) => setObjects((list) => list.map((o) => (o.id === id ? { ...o, ...r } : o)))}
              onObjectRotate={(id, rotation) => setObjects((list) => list.map((o) => (o.id === id ? { ...o, rotation } : o)))}
            />
            <span className={styles.chipCorner}>
              <Chip title={d.overlap} icon="alert" warn />
            </span>
          </div>
          <div className={styles.row}>
            <ToolButton icon="cursor" title={d.toolSelect} onClick={noop} active />
            <ToolButton icon="plus" title={d.toolTable} onClick={noop} />
            <ToolButton icon="bar" title={d.toolBar} onClick={noop} />
            <ToolButton icon="wall" title={d.toolWall} onClick={noop} />
            <ToolButton icon="copy" title={d.toolCopy} onClick={noop} disabled />
            <ToolButton icon="trash" title={d.toolDelete} onClick={noop} danger />
          </div>
        </Section>

        <Section title={t.sections.statuses}>
          <div className={styles.statusMap}>
            <HallMap
              objects={STATUS_ROW.map((o, i) => ({ ...o, x: 4 + i * 18, y: 6 }))}
              statuses={DEMO_STATUSES}
              fieldW={96}
              fieldH={24}
              fit
              onObjectTap={noop}
            />
          </div>
          {/* ObjectShape alone needs the scale HallMap normally provides: 160px for 40 units. */}
          <MapContext.Provider value={{ unitPx: 4, warnIds: new Set() }}>
            <svg className={styles.shapeRow} viewBox="0 0 40 12">
              <ObjectShape object={{ ...STATUS_ROW[2]!, x: 2, y: 2, w: 12, h: 8 }} status="green" badge="18м" />
              <ObjectShape object={{ ...STATUS_ROW[3]!, x: 18, y: 2, w: 12, h: 8 }} status="yellow" badge={d.erlan} selected />
            </svg>
          </MapContext.Provider>
        </Section>

        <Section title={t.sections.forms}>
          <div className={styles.stack}>
            <Stepper label={d.width} value={width} min={1} max={60} step={1} onChange={setWidth} />
            <Stepper label={d.missedAfter} value={2} min={1} max={60} step={1} onChange={noop} error={d.missedError} />
            <span className={styles.label}>
              {d.rotation}: {rotation}°
            </span>
            <Slider value={rotation} min={0} max={180} step={15} ticks onChange={setRotation} />
            <SegmentedControl
              options={[
                { value: 'circle', label: d.shapeCircle, icon: 'circle' },
                { value: 'square', label: d.shapeSquare, icon: 'square' },
                { value: 'rect', label: d.shapeRect, icon: 'rect' },
              ]}
              value={shape}
              onChange={setShape}
              stacked
            />
            <Input value={name} onChange={setName} label={d.name} error={name === '' ? d.nameError : undefined} />
            <CodeInput length={4} value={code} onChange={setCode} />
          </div>
        </Section>

        <Section title={t.sections.overlays}>
          <div className={styles.row}>
            <Button title={d.openSheet} onClick={() => setSheetOpen(true)} variant="sec" size="md" icon="swap" />
            <Button title={d.openDialog} onClick={() => setDialogOpen(true)} variant="gdan" size="md" icon="stop" />
          </div>
          <Toast message={d.toast} tone="green" />
          <Toast message={d.overdue('02:10')} tone="red" actionTitle={d.toastAction} onAction={noop} />
          <Sheet
            open={sheetOpen}
            onClose={() => setSheetOpen(false)}
            title={d.sheetTitle}
            footer={<Button title={d.transfer} onClick={() => setSheetOpen(false)} variant="pri" size="lg" icon="swap" />}
          >
            <p className={styles.text}>{d.sheetBody}</p>
          </Sheet>
          <ConfirmDialog
            open={dialogOpen}
            title={d.dialogTitle}
            message={d.dialogMessage}
            confirmTitle={d.finish}
            onConfirm={() => setDialogOpen(false)}
            onCancel={() => setDialogOpen(false)}
            destructive
          />
        </Section>

        <Section title={t.sections.states}>
          <Card>
            <EmptyState icon="list" title={d.emptyTitle} message={d.emptyMessage} actionTitle={d.emptyAction} onAction={noop} />
          </Card>
          <div className={styles.row}>
            <Spinner />
            <Spinner size={32} />
          </div>
        </Section>

        <Section title={t.sections.icons}>
          <div className={styles.icons}>
            {ICON_NAMES.map((n) => (
              <span key={n} className={styles.icon}>
                <Icon name={n} size={24} />
                <span>{n}</span>
              </span>
            ))}
          </div>
        </Section>
      </div>
    </Screen>
  );
}
