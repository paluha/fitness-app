'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ListChecks } from 'lucide-react';
import { TodoCard } from './TodoCard';

/**
 * Быстрый доступ к To-Do: кнопка в шапке рядом с профилем (с числом
 * открытых пунктов) и панель снизу поверх экрана. Главную не занимает.
 *
 * Панель смонтирована всегда (скрыта, пока закрыта): список уже загружен,
 * открывается сразу, а число на кнопке обновляется само — в том числе когда
 * пункты добавляет Алиса из Telegram.
 */

const noop = () => () => {};
/** Закрыть панель, если её протащили вниз больше чем на столько. */
const CLOSE_DRAG = 90;

export function TodoQuick({ plannerTodos, onPlannerImported }: {
  plannerTodos: { id: string; title: string }[];
  onPlannerImported: (ids: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(0);
  // Панель — в body (поверх всего), а body есть только в браузере.
  const inBrowser = useSyncExternalStore(noop, () => true, () => false);
  const drag = useRef<{ id: number; y: number; dy: number } | null>(null);
  const close = useCallback(() => setOpen(false), []);

  // Пока панель открыта, страница под ней не прокручивается; Esc закрывает
  // (но если поверх открыто окно пункта или темы — сначала его).
  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    root.classList.add('td-sheet-open');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.tx-dialog')) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => { root.classList.remove('td-sheet-open'); document.removeEventListener('keydown', onKey); };
  }, [open]);

  // Панель тянется вниз за полоску сверху или за заголовок.
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (t.closest('button, input, textarea, a') || !t.closest('.td-sheet-grab, .td-head')) return;
    drag.current = { id: e.pointerId, y: e.clientY, dy: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.style.transition = 'none';
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    d.dy = Math.max(0, e.clientY - d.y);
    e.currentTarget.style.transform = `translateY(${d.dy}px)`;
  };
  const endDrag = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    // Сброс до смены класса: уезжает вниз с того места, где отпустили.
    e.currentTarget.style.transition = '';
    e.currentTarget.style.transform = '';
    if (!cancelled && d.dy > CLOSE_DRAG) setOpen(false);
  };

  const label = count > 0 ? `To-Do: ${count} открыто` : 'To-Do';

  return (
    <>
      <button type="button" className="btn-press tx-todobtn" onClick={() => setOpen(true)} aria-label={label} aria-expanded={open}>
        <ListChecks size={17} />
        {count > 0 && <b>{count > 99 ? '99+' : count}</b>}
      </button>
      {inBrowser && createPortal(
        <>
          <div className={'td-sheet-backdrop' + (open ? ' is-open' : '')} onClick={close} aria-hidden="true" />
          <div
            className={'td-sheet' + (open ? ' is-open' : '')}
            role="dialog"
            aria-modal="true"
            aria-label="To-Do"
            inert={!open}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={e => endDrag(e, false)}
            onPointerCancel={e => endDrag(e, true)}
          >
            <div className="td-sheet-grab" aria-hidden="true" />
            <div className="td-sheet-scroll">
              <TodoCard
                open={open}
                onClose={close}
                onCount={setCount}
                plannerTodos={plannerTodos}
                onPlannerImported={onPlannerImported}
              />
            </div>
          </div>
        </>,
        document.body,
      )}
    </>
  );
}
