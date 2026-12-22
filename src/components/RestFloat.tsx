'use client';

import { useEffect, useSyncExternalStore } from 'react';

/**
 * Отдых — цифрами вверху экрана, куда бы ни прокрутили.
 *
 * Таймер отдыха живёт в карточке упражнения и уезжает вместе с ней: между
 * подходами листают вниз посмотреть следующее упражнение — и отсчёт уже не
 * видно. Каждый таймер отдыха сообщает сюда свой остаток, а капсула вверху
 * показывает только цифры. Нажатие на неё возвращает к самому таймеру.
 *
 * Капсула видна, пока отдых идёт или стоит на паузе. Закончился — исчезает:
 * о конце отдыха и так звенит колокольчик.
 */

type Entry = {
  left: number;
  running: boolean;
  // Порядок запуска: если отдых идёт в двух местах, показываем последний.
  order: number;
  el: HTMLElement | null;
};

const entries = new Map<number, Entry>();
const listeners = new Set<() => void>();
let seq = 0;
let current: Entry | null = null;

function recompute() {
  let best: Entry | null = null;
  for (const e of entries.values()) {
    if (!best || (e.running && !best.running) || (e.running === best.running && e.order > best.order)) best = e;
  }
  current = best;
  for (const l of listeners) l();
}

/** Таймер отдыха сообщает остаток: идёт или на паузе. */
export function publishRest(id: number, state: { left: number; running: boolean; el: HTMLElement | null }) {
  const prev = entries.get(id);
  const order = state.running && !prev?.running ? ++seq : (prev?.order ?? ++seq);
  if (prev && prev.left === state.left && prev.running === state.running && prev.el === state.el) return;
  entries.set(id, { ...state, order });
  recompute();
}

/** Отдых закончился, сброшен или таймер ушёл с экрана. */
export function clearRest(id: number) {
  if (!entries.delete(id)) return;
  recompute();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export function RestFloat() {
  const rest = useSyncExternalStore(subscribe, () => current, () => null);
  const shown = rest !== null;

  // Пока капсула наверху, приветствие в шапке прячем: иначе цифры легли бы
  // поверх него, когда страница прокручена к началу.
  useEffect(() => {
    document.documentElement.classList.toggle('tx-resting', shown);
    return () => document.documentElement.classList.remove('tx-resting');
  }, [shown]);

  if (!rest) return null;
  return (
    <button
      type="button"
      className={'tx-restfloat' + (rest.running ? ' is-running' : ' is-paused')}
      onClick={() => rest.el?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
      aria-label={(rest.running ? 'Отдых, осталось ' : 'Отдых на паузе, осталось ') + fmt(rest.left) + ' — показать таймер'}
    >
      <span role="timer">{fmt(rest.left)}</span>
    </button>
  );
}
