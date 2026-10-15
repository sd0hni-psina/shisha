import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { HallObject } from '../api/types';
import { ru } from '../i18n/ru';
import { AppBar } from './AppBar';
import { Badge } from './Badge';
import { Button } from './Button';
import buttonStyles from './Button.module.css';
import { Card } from './Card';
import { CodeInput, sanitizeCode } from './CodeInput';
import { ConfirmDialog } from './ConfirmDialog';
import { HallMap } from './HallMap';
import { IconButton } from './IconButton';
import { MapContext } from './mapContext';
import { ObjectShape } from './ObjectShape';
import { Ring } from './Ring';
import { SegmentedControl } from './SegmentedControl';
import { Sheet } from './Sheet';
import { isAnySheetOpen, resetSheetTrackerForTests } from './sheetTracker';
import { Stepper } from './Stepper';
import { TabBar } from './TabBar';
import { TaskCard } from './TaskCard';
import { TaskRow } from './TaskRow';
import { Toast } from './Toast';
import { ToolButton } from './ToolButton';

afterEach(() => {
  cleanup();
  resetSheetTrackerForTests();
});

describe('Button', () => {
  it('fires onClick once per tap', () => {
    const onClick = vi.fn();
    render(<Button title="Выполнено" onClick={onClick} variant="pri" size="md" />);
    fireEvent.click(screen.getByRole('button', { name: 'Выполнено' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('ignores taps while loading and says it is busy', () => {
    const onClick = vi.fn();
    render(<Button title="Беру" onClick={onClick} variant="sec" size="md" loading />);
    const button = screen.getByRole('button', { name: /Беру/ });
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(within(button).getByRole('status', { name: ru.ui.loading })).toBeTruthy();
  });

  it('ignores taps when disabled', () => {
    const onClick = vi.fn();
    render(<Button title="Завершить" onClick={onClick} variant="dan" size="lg" disabled />);
    fireEvent.click(screen.getByRole('button', { name: 'Завершить' }));
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('IconButton', () => {
  it('is named by its aria label and reports the active state', () => {
    render(<IconButton icon="settings" onClick={() => undefined} ariaLabel="Настройки" active />);
    const button = screen.getByRole('button', { name: 'Настройки' });
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });

  it('does not fire while disabled', () => {
    const onClick = vi.fn();
    render(<IconButton icon="undo" onClick={onClick} ariaLabel="Отменить" disabled />);
    fireEvent.click(screen.getByRole('button', { name: 'Отменить' }));
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('ToolButton', () => {
  it('shows its caption, reports the active tool and fires on tap', () => {
    const onClick = vi.fn();
    render(<ToolButton icon="cursor" title="Выбор" onClick={onClick} active />);
    const tool = screen.getByRole('button', { name: 'Выбор' });
    expect(tool.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(tool);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('does not fire while disabled', () => {
    const onClick = vi.fn();
    render(<ToolButton icon="trash" title="Удалить" onClick={onClick} danger disabled />);
    fireEvent.click(screen.getByRole('button', { name: 'Удалить' }));
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('Badge', () => {
  it('shows the word next to the icon, so color is not the only carrier', () => {
    const { container } = render(<Badge title="Просрочен" tone="red" icon="alert" />);
    expect(screen.getByText('Просрочен')).toBeTruthy();
    expect(container.querySelector('[data-icon="alert"]')).not.toBeNull();
  });

  // tech.md §12 v12, T20: a Badge with onClick becomes a <button>, its own visible words its name.
  it('stays a plain span without onClick and becomes a button with it', () => {
    const { rerender } = render(<Badge title="Доступно обновление" tone="accent" />);
    expect(screen.queryByRole('button', { name: 'Доступно обновление' })).toBeNull();

    const onClick = vi.fn();
    rerender(<Badge title="Доступно обновление" tone="accent" onClick={onClick} />);
    fireEvent.click(screen.getByRole('button', { name: 'Доступно обновление' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('TaskCard', () => {
  it('offers the claim action while nobody took the task', () => {
    const onClaim = vi.fn();
    render(<TaskCard objectLabel="Стол 4" title="Стряхните угли" timeText="просрочено 02:10" tone="red" onClaim={onClaim} />);
    fireEvent.click(screen.getByRole('button', { name: ru.ui.claim }));
    expect(onClaim).toHaveBeenCalledTimes(1);
  });

  it('shows who took the task instead of the claim action', () => {
    render(
      <TaskCard objectLabel="Стол 9" title="Стряхните угли" timeText="скоро 01:30" tone="yellow" claimedBy="Ерлан" onClaim={() => undefined} />,
    );
    expect(screen.getByText('Ерлан')).toBeTruthy();
    expect(screen.queryByRole('button', { name: ru.ui.claim })).toBeNull();
  });

  // tech.md §12 v12, P5: a self-claimed confirmable task gets «Выполнено» instead of its own name.
  it('shows «Выполнено» instead of the name on a task the master took themselves', () => {
    const onConfirm = vi.fn();
    render(
      <TaskCard objectLabel="Стол 9" title="Стряхните угли" timeText="скоро 01:30" tone="yellow" claimedBy="Я" claimedByMe onConfirm={onConfirm} />,
    );
    expect(screen.queryByText('Я')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ru.hookah.confirm }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('still shows the name, not «Выполнено», without onConfirm', () => {
    render(<TaskCard objectLabel="Стол 9" title="Стряхните угли" timeText="скоро 01:30" tone="yellow" claimedBy="Я" claimedByMe />);
    expect(screen.getByText('Я')).toBeTruthy();
    expect(screen.queryByRole('button', { name: ru.hookah.confirm })).toBeNull();
  });

  it('blocks «Выполнено» while its own request runs, same as «Беру»', () => {
    const onConfirm = vi.fn();
    render(
      <TaskCard
        objectLabel="Стол 9"
        title="Стряхните угли"
        timeText="скоро 01:30"
        tone="yellow"
        claimedBy="Я"
        claimedByMe
        onConfirm={onConfirm}
        confirmDisabled
      />,
    );
    const confirm = screen.getByRole<HTMLButtonElement>('button', { name: ru.hookah.confirm });
    expect(confirm.disabled).toBe(true);
    fireEvent.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  // tech.md §12 v12 (P6): Station mode grows «Беру» and «Выполнено» from sm to md.
  it('grows the claim and confirm buttons with big', () => {
    render(<TaskCard objectLabel="Стол 4" title="Стряхните угли" timeText="+02:10" tone="red" onClaim={() => undefined} big />);
    const claim = screen.getByRole('button', { name: ru.ui.claim });
    expect(claim.className.split(' ')).toContain(buttonStyles.md);
    cleanup();
    render(<TaskCard objectLabel="Стол 9" title="Стряхните угли" timeText="скоро 01:30" tone="yellow" claimedBy="Я" claimedByMe onConfirm={() => undefined} big />);
    const confirm = screen.getByRole('button', { name: ru.hookah.confirm });
    expect(confirm.className.split(' ')).toContain(buttonStyles.md);
  });

  it('stays at sm without big', () => {
    render(<TaskCard objectLabel="Стол 4" title="Стряхните угли" timeText="+02:10" tone="red" onClaim={() => undefined} />);
    const claim = screen.getByRole('button', { name: ru.ui.claim });
    expect(claim.className.split(' ')).toContain(buttonStyles.sm);
  });
});

describe('TaskCard claimDisabled (v8)', () => {
  it('shows «Беру» but does not take a tap', () => {
    const onClaim = vi.fn();
    render(<TaskCard objectLabel="Стол 4" title="Стряхните угли" timeText="+02:10" tone="red" onClaim={onClaim} claimDisabled />);
    const claim = screen.getByRole<HTMLButtonElement>('button', { name: ru.ui.claim });
    expect(claim.disabled).toBe(true);
    fireEvent.click(claim);
    expect(onClaim).not.toHaveBeenCalled();
  });
});

describe('TaskCard and TaskRow as tap targets (v6)', () => {
  it('opens the object on a card tap or Enter, while the claim button only claims', () => {
    const onClick = vi.fn();
    const onClaim = vi.fn();
    render(<TaskCard objectLabel="Стол 4" title="Стряхните угли" timeText="+02:10" tone="red" onClaim={onClaim} onClick={onClick} />);
    const card = screen.getByRole('button', { name: /Стол 4/ });
    fireEvent.click(card);
    fireEvent.keyDown(card, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: ru.ui.claim }));
    expect(onClick).toHaveBeenCalledTimes(2);
    expect(onClaim).toHaveBeenCalledTimes(1);
  });

  it('stays a plain card and a plain row without onClick', () => {
    render(
      <>
        <TaskCard objectLabel="Стол 4" title="Стряхните угли" timeText="+02:10" tone="red" />
        <TaskRow objectLabel="Стол 9" title="Стряхните угли" timeText="01:30" tone="yellow" />
      </>,
    );
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('makes the whole row one target', () => {
    const onClick = vi.fn();
    render(<TaskRow objectLabel="Стол 9" title="Стряхните угли" timeText="01:30" tone="yellow" onClick={onClick} />);
    const row = screen.getByRole('button', { name: /Стол 9/ });
    fireEvent.click(row);
    fireEvent.keyDown(row, { key: ' ' });
    expect(onClick).toHaveBeenCalledTimes(2);
  });
});

describe('Card', () => {
  it('acts as one button with Enter when it has onClick', () => {
    const onClick = vi.fn();
    render(
      <Card tone="red" onClick={onClick}>
        Стол 7
      </Card>,
    );
    const card = screen.getByRole('button');
    fireEvent.keyDown(card, { key: 'Enter' });
    fireEvent.click(card);
    expect(onClick).toHaveBeenCalledTimes(2);
  });
});

describe('SegmentedControl', () => {
  const options = [
    { value: 'hall', label: 'Зал' },
    { value: 'tasks', label: 'Задачи' },
  ] as const;

  it('switches by tap and by arrow keys', () => {
    const onChange = vi.fn();
    render(<SegmentedControl options={[...options]} value="hall" onChange={onChange} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Задачи' }));
    expect(onChange).toHaveBeenLastCalledWith('tasks');
    fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith('tasks');
    fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenLastCalledWith('tasks');
    expect(screen.getByRole('radio', { name: 'Зал' }).getAttribute('aria-checked')).toBe('true');
  });

  it('keeps the same choice and names when stacked', () => {
    const onChange = vi.fn();
    render(<SegmentedControl options={[{ value: 'circle', label: 'Круг', icon: 'circle' }, { value: 'rect', label: 'Прямоуг.', icon: 'rect' }]} value="rect" onChange={onChange} stacked />);
    expect(screen.getByRole('radio', { name: 'Прямоуг.' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('radio', { name: 'Круг' }));
    expect(onChange).toHaveBeenCalledWith('circle');
  });
});

describe('Stepper', () => {
  it('steps within bounds and disables the button at a bound', () => {
    const onChange = vi.fn();
    const { rerender } = render(<Stepper label="Места" value={4} min={0} max={30} step={1} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: `${ru.ui.increase}: Места` }));
    expect(onChange).toHaveBeenLastCalledWith(5);
    rerender(<Stepper label="Места" value={30} min={0} max={30} step={1} onChange={onChange} />);
    const plus = screen.getByRole<HTMLButtonElement>('button', { name: `${ru.ui.increase}: Места` });
    expect(plus.disabled).toBe(true);
  });
});

describe('Stepper error (v8)', () => {
  it('shows the reason under the row and names it as the group description', () => {
    render(<Stepper label="Пропущено" value={2} min={1} max={60} step={1} onChange={() => undefined} error="Больше, чем запас" />);
    const group = screen.getByRole('group', { name: 'Пропущено' });
    expect(screen.getByRole('alert').textContent).toBe('Больше, чем запас');
    expect(group.getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id);
  });

  it('keeps the same buttons when the reason comes and goes', () => {
    const { rerender } = render(<Stepper label="Места" value={4} min={0} max={30} step={1} onChange={() => undefined} />);
    const plus = screen.getByRole('button', { name: `${ru.ui.increase}: Места` });
    rerender(<Stepper label="Места" value={4} min={0} max={30} step={1} onChange={() => undefined} error="Ошибка" />);
    expect(screen.getByRole('button', { name: `${ru.ui.increase}: Места` })).toBe(plus);
  });
});

describe('AppBar title button (v8)', () => {
  it('keeps a plain heading without onTitleClick', () => {
    render(<AppBar title="Зал у окна" subtitle="Кальянная" />);
    expect(screen.getByRole('heading', { name: 'Зал у окна' })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('turns title and subtitle into one button inside the heading', () => {
    const onTitleClick = vi.fn();
    render(<AppBar title="Зал у окна" subtitle="Кальянная" onTitleClick={onTitleClick} />);
    const button = screen.getByRole('button', { name: /Зал у окна/ });
    expect(within(screen.getByRole('heading')).getByRole('button')).toBe(button);
    expect(button.textContent).toContain('Кальянная');
    fireEvent.click(button);
    expect(onTitleClick).toHaveBeenCalledTimes(1);
  });
});

describe('CodeInput', () => {
  it('keeps digits only and at most four of them', () => {
    expect(sanitizeCode('12-34', 4)).toBe('1234');
    expect(sanitizeCode('a1b2c3d4e5', 4)).toBe('1234');
    expect(sanitizeCode('', 4)).toBe('');
  });

  it('reports a pasted code without separators', () => {
    const onChange = vi.fn();
    render(<CodeInput length={4} value="" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(ru.ui.code), { target: { value: '48 15 99' } });
    expect(onChange).toHaveBeenLastCalledWith('4815');
  });

  it('asks the phone for the numeric keyboard and one-time-code autofill', () => {
    render(<CodeInput length={4} value="48" onChange={() => undefined} />);
    const input = screen.getByLabelText(ru.ui.code);
    expect(input.getAttribute('inputmode')).toBe('numeric');
    expect(input.getAttribute('autocomplete')).toBe('one-time-code');
  });
});

describe('Sheet and ConfirmDialog', () => {
  // tech.md §12 v12, T20: the update prompt reads this before applying a build silently.
  it('registers itself as an open sheet while mounted open, and nothing else', () => {
    expect(isAnySheetOpen()).toBe(false);
    const { rerender, unmount } = render(
      <Sheet open={false} onClose={() => undefined} title="Перенос">
        тело
      </Sheet>,
    );
    expect(isAnySheetOpen()).toBe(false);

    rerender(
      <Sheet open onClose={() => undefined} title="Перенос">
        тело
      </Sheet>,
    );
    expect(isAnySheetOpen()).toBe(true);

    unmount();
    expect(isAnySheetOpen()).toBe(false);
  });

  it('renders nothing while closed', () => {
    render(
      <Sheet open={false} onClose={() => undefined} title="Перенос">
        тело
      </Sheet>,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes on Escape and on the close button', () => {
    const onClose = vi.fn();
    render(
      <Sheet open onClose={onClose} title="Перенос">
        тело
      </Sheet>,
    );
    expect(screen.getByRole('dialog', { name: 'Перенос' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: ru.ui.close }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('confirms and cancels', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Завершить кальян?"
        message="Будущие задачи отменятся"
        confirmTitle="Завершить"
        onConfirm={onConfirm}
        onCancel={onCancel}
        destructive
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Завершить' }));
    fireEvent.click(screen.getByRole('button', { name: ru.ui.cancel }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe('TabBar', () => {
  it('shows the task counter and reports the tapped index', () => {
    const onChange = vi.fn();
    render(
      <TabBar
        items={[
          { icon: 'grid', title: 'Зал' },
          { icon: 'list', title: 'Задачи', badge: 3 },
        ]}
        value={0}
        onChange={onChange}
      />,
    );
    const tasks = screen.getByRole('tab', { name: /Задачи/ });
    expect(within(tasks).getByText('3')).toBeTruthy();
    fireEvent.click(tasks);
    expect(onChange).toHaveBeenCalledWith(1);
    expect(screen.getByRole('tab', { name: /Зал/ }).getAttribute('aria-selected')).toBe('true');
  });
});

describe('Toast', () => {
  it('announces politely through role status', () => {
    render(<Toast message="Связь восстановлена" tone="green" />);
    expect(screen.getByRole('status').textContent).toContain('Связь восстановлена');
  });
});

describe('Ring', () => {
  it('reads the remaining time and its hint to a screen reader', () => {
    render(<Ring progress={0.62} centerText="42:10" centerHint="до конца кальяна" tone="green" />);
    expect(screen.getByRole('img', { name: '42:10, до конца кальяна' })).toBeTruthy();
  });
});

const obj = (over: Partial<HallObject>): HallObject => ({
  id: 'o1', hall_id: 'h1', kind: 'table', label: '7', shape: 'rect', x: 40, y: 42, w: 10, h: 6, rotation: 0, seats: 4, ...over,
});

function inSvg(node: React.ReactNode, unitPx = 4) {
  return render(
    <MapContext.Provider value={{ unitPx, warnIds: new Set() }}>
      <svg>{node}</svg>
    </MapContext.Provider>,
  );
}

describe('ObjectShape', () => {
  it.each([
    ['green', 'circle'],
    ['yellow', 'diamond'],
    ['red', 'triangle'],
  ] as const)('draws a %s status with a %s pip', (status, pip) => {
    const { container } = inSvg(<ObjectShape object={obj({})} status={status} />);
    expect(container.querySelector(`[data-pip="${pip}"]`)).not.toBeNull();
  });

  it('draws no pip for a free object and names it in the title', () => {
    const { container } = inSvg(<ObjectShape object={obj({})} status="free" />);
    expect(container.querySelector('[data-pip]')).toBeNull();
    expect(container.querySelector('title')?.textContent).toBe(`7, ${ru.ui.status.free}`);
  });

  it('draws a partition as a bare wall without label or pip', () => {
    const { container } = inSvg(<ObjectShape object={obj({ kind: 'partition', label: '' })} status="green" />);
    expect(container.querySelector('text')).toBeNull();
    expect(container.querySelector('[data-pip]')).toBeNull();
  });

  it('keeps the label at 12 screen px whatever the zoom', () => {
    for (const unitPx of [1.5, 4, 9]) {
      const { container, unmount } = inSvg(<ObjectShape object={obj({})} status="green" />, unitPx);
      const size = Number(container.querySelector('text')?.getAttribute('font-size'));
      expect(size * unitPx).toBeCloseTo(12, 6);
      unmount();
    }
  });
});

describe('HallMap', () => {
  const objects = [obj({ id: 't7' }), obj({ id: 'w1', kind: 'partition', label: '', x: 98, y: 34, w: 2, h: 60 })];

  it('reports a tap on any object, partitions included', () => {
    const onTap = vi.fn();
    render(<HallMap objects={objects} statuses={{ t7: 'green' }} fieldW={160} fieldH={100} onObjectTap={onTap} />);
    fireEvent.click(screen.getByRole('button', { name: `7, ${ru.ui.status.green}` }));
    fireEvent.click(screen.getByRole('button', { name: ru.map.partition }));
    expect(onTap.mock.calls).toEqual([['t7'], ['w1']]);
  });

  it('hands each object its caption and keeps the name for screen readers', () => {
    const { container } = render(
      <MapContext.Provider value={{ unitPx: 4, warnIds: new Set() }}>
        <svg>
          <ObjectShape object={obj({ id: 't7', w: 12, h: 8 })} status="green" badge="18м" />
        </svg>
      </MapContext.Provider>,
    );
    expect(container.textContent).toContain('18м');
    cleanup();
    // A big table on a small field: wide enough on any test viewport for the caption to show.
    const big = [obj({ id: 't7', x: 0, y: 0, w: 40, h: 30 })];
    const map = render(<HallMap objects={big} statuses={{ t7: 'green' }} badges={{ t7: '18м' }} fieldW={40} fieldH={40} fit onObjectTap={() => undefined} />);
    expect(screen.getByRole('button', { name: `7, ${ru.ui.status.green}` }).textContent).toContain('18м');
    map.unmount();
  });

  it('opens an object from the keyboard', () => {
    const onTap = vi.fn();
    render(<HallMap objects={objects} statuses={{}} fieldW={160} fieldH={100} onObjectTap={onTap} />);
    fireEvent.keyDown(screen.getByRole('button', { name: `7, ${ru.ui.status.free}` }), { key: 'Enter' });
    expect(onTap).toHaveBeenCalledWith('t7');
  });

  it('draws corner and rotation handles with the angle for the selected object in the editor', () => {
    const turned = [obj({ id: 't7', rotation: 45 }), objects[1] as HallObject];
    const { container } = render(<HallMap objects={turned} statuses={{}} fieldW={160} fieldH={100} onObjectTap={() => undefined} editable selectedId="t7" />);
    const handles = [...container.querySelectorAll('[data-handle]')].map((h) => h.getAttribute('data-handle'));
    expect(handles).toEqual(['nw', 'ne', 'se', 'sw', 'rotate']);
    expect(container.textContent).toContain(ru.map.degrees(45));
  });

  it('draws no handles outside the editor', () => {
    const { container } = render(<HallMap objects={objects} statuses={{}} fieldW={160} fieldH={100} onObjectTap={() => undefined} selectedId="t7" />);
    expect(container.querySelectorAll('[data-handle]')).toHaveLength(0);
  });

  it('reports a tap on the empty field but not on an object', () => {
    const onBackground = vi.fn();
    const onTap = vi.fn();
    const { container } = render(
      <HallMap objects={objects} statuses={{}} fieldW={160} fieldH={100} onObjectTap={onTap} editable onBackgroundTap={onBackground} />,
    );
    fireEvent.click(screen.getByRole('button', { name: `7, ${ru.ui.status.free}` }));
    expect(onBackground).not.toHaveBeenCalled();
    const field = container.querySelector('svg > rect');
    expect(field).not.toBeNull();
    fireEvent.click(field as Element);
    expect(onBackground).toHaveBeenCalledOnce();
    expect(onTap).toHaveBeenCalledOnce();
  });

  it('reports the visible field to the parent', () => {
    const onViewport = vi.fn();
    render(<HallMap objects={objects} statuses={{}} fieldW={160} fieldH={100} onObjectTap={() => undefined} onViewportChange={onViewport} />);
    expect(onViewport).toHaveBeenCalledWith({ x: 0, y: 0, w: 160, h: 100 });
  });

  // tech.md §12 v12 (P7): a tiny object stays reachable past its own tiny shape, through its grown
  // padding. The field never gets a container size in jsdom, so a client px here is a field unit.
  it('reaches a tiny object through its grown padding, not only its own shape', () => {
    const onTap = vi.fn();
    const tiny = [obj({ id: 'a', x: 50, y: 50, w: 2, h: 2 })];
    const { container } = render(<HallMap objects={tiny} statuses={{}} fieldW={160} fieldH={100} onObjectTap={onTap} />);
    const hit = container.querySelector('rect[data-object-id="a"]');
    expect(hit).not.toBeNull();
    // (40, 40) sits outside the 2x2 body at (50, 50) but inside its grown --target padding.
    fireEvent.click(hit as Element, { clientX: 40, clientY: 40 });
    expect(onTap).toHaveBeenCalledWith('a');
  });
});

describe('Countdown', () => {
  it('counts down on server time and adds "+" after the deadline', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse('2026-09-23T18:00:58.000Z'));
    const { Countdown } = await import('./Countdown');
    render(<Countdown target="2026-09-23T18:01:00.000Z" mode="down" />);
    expect(screen.getByText('00:02')).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByText(`${ru.map.overdueSign}00:01`)).toBeTruthy();
    vi.useRealTimers();
  });

  it('counts up from the start', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse('2026-09-23T18:20:00.000Z'));
    const { Countdown } = await import('./Countdown');
    render(<Countdown target="2026-09-23T19:20:00.000Z" from="2026-09-23T18:00:00.000Z" mode="up" />);
    expect(screen.getByText('20:00')).toBeTruthy();
    vi.useRealTimers();
  });
});
