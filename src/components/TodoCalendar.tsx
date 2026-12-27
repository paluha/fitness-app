'use client';

import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import { TxDialog } from './TxDialog';
import type { TodoHabitDto, TodoMarkDto, TodoState } from '@/lib/todo';

/**
 * Календарь «что делал» во вкладке To-Do: занятия (велосипед, баня…),
 * отметки по дням и «последний раз». Отмечать — касанием: сегодня одной
 * кнопкой сверху, любой прошедший день — через клетку календаря.
 */

type Send = (op: Record<string, unknown> & { op: string }, optimistic?: (s: TodoState) => TodoState) => Promise<boolean>;

const COLORS = ['#ff5c35', '#2f7de1', '#1f9d55', '#8b5cf6', '#d99a00', '#e04f8c', '#0f9b9b', '#7a6f62'];
export const habitColor = (c: number) => COLORS[((c % COLORS.length) + COLORS.length) % COLORS.length];
const tint = (c: number) => habitColor(c) + '24';

const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MONTHS_IN = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];
const WEEKDAYS = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];
const WD_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
/** Календарь листается назад на год — столько отметок отдаёт сервер. */
const MONTHS_BACK = 12;

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10, m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
}

/** День по часам телефона: «сегодня» у человека, а не у сервера. */
function localDay(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const dayMs = (day: string) => Date.parse(day + 'T00:00:00Z');
const diffDays = (from: string, to: string) => Math.round((dayMs(to) - dayMs(from)) / 864e5);
const monthOf = (day: string) => day.slice(0, 7);
function shiftMonth(month: string, n: number) {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
const monthIdx = (month: string) => Number(month.slice(5, 7)) - 1;

/** «сегодня», «вчера», «5 дней назад». */
function relDay(day: string, today: string) {
  const n = diffDays(day, today);
  if (n <= 0) return 'сегодня';
  if (n === 1) return 'вчера';
  return `${n} ${plural(n, 'день', 'дня', 'дней')} назад`;
}
/** «26.12», а из прошлого года — «26.12.25». */
function shortDate(day: string, today: string) {
  const s = `${day.slice(8, 10)}.${day.slice(5, 7)}`;
  return day.slice(0, 4) === today.slice(0, 4) ? s : `${s}.${day.slice(2, 4)}`;
}
function dayTitle(day: string, today: string) {
  const d = new Date(dayMs(day));
  const s = `${WEEKDAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS_GEN[d.getUTCMonth()]}`;
  return day.slice(0, 4) === today.slice(0, 4) ? s : `${s} ${day.slice(0, 4)}`;
}

export function TodoCalendar({ habits, marks, send }: { habits: TodoHabitDto[]; marks: TodoMarkDto[]; send: Send }) {
  const [today, setToday] = useState(() => localDay(new Date()));
  const [month, setMonth] = useState(() => monthOf(localDay(new Date())));
  const [focus, setFocus] = useState<string | null>(null);
  const [dayDlg, setDayDlg] = useState<string | null>(null);
  const [habitDlg, setHabitDlg] = useState<TodoHabitDto | 'new' | null>(null);

  // Полночь прошла, пока приложение было открыто или в фоне, — «сегодня» новое.
  useEffect(() => {
    const tick = () => setToday(localDay(new Date()));
    document.addEventListener('visibilitychange', tick);
    const timer = setInterval(tick, 60000);
    return () => { document.removeEventListener('visibilitychange', tick); clearInterval(timer); };
  }, []);

  const byDay = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const x of marks) {
      if (!m.has(x.day)) m.set(x.day, new Set());
      m.get(x.day)!.add(x.habitId);
    }
    return m;
  }, [marks]);

  // «Последний раз» — по отметкам на экране (их правка видна сразу), а если
  // их за год нет — по тому, что сказал сервер.
  const lastOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const x of marks) if (!m.has(x.habitId) || m.get(x.habitId)! < x.day) m.set(x.habitId, x.day);
    return (h: TodoHabitDto) => m.get(h.id) ?? (marks.length && h.lastDay && h.lastDay >= marks[0].day ? null : h.lastDay);
  }, [marks]);

  const byLast = useMemo(() => [...habits].sort((a, b) => {
    const la = lastOf(a) ?? '', lb = lastOf(b) ?? '';
    return la === lb ? a.name.localeCompare(b.name, 'ru') : lb.localeCompare(la);
  }), [habits, lastOf]);

  const habitById = useMemo(() => new Map(habits.map(h => [h.id, h])), [habits]);

  const toggle = (habitId: string, day: string, on: boolean) => {
    void send({ op: 'mark.set', habitId, day, on }, s => ({
      ...s,
      marks: on
        ? [...s.marks.filter(m => !(m.habitId === habitId && m.day === day)), { habitId, day }]
        : s.marks.filter(m => !(m.habitId === habitId && m.day === day)),
    }));
  };

  // Сетка месяца: с понедельника, пустые клетки до первого числа.
  const cells = useMemo(() => {
    const first = month + '-01';
    const lead = (new Date(dayMs(first)).getUTCDay() + 6) % 7;
    const days = new Date(Date.UTC(Number(month.slice(0, 4)), monthIdx(month) + 1, 0)).getUTCDate();
    const out: (string | null)[] = Array(lead).fill(null);
    for (let d = 1; d <= days; d++) out.push(`${month}-${String(d).padStart(2, '0')}`);
    while (out.length % 7) out.push(null);
    return out;
  }, [month]);

  const thisMonth = monthOf(today);
  const canPrev = month > shiftMonth(thisMonth, -MONTHS_BACK);
  const canNext = month < thisMonth;
  const todaySet = byDay.get(today);
  const inMonth = (habitId: string) => marks.filter(m => m.habitId === habitId && monthOf(m.day) === month).length;

  const pickFocus = (h: TodoHabitDto) => {
    if (focus === h.id) { setFocus(null); return; }
    setFocus(h.id);
    // Сразу показать месяц, где было в последний раз.
    const last = lastOf(h);
    if (last && monthOf(last) !== month && monthOf(last) >= shiftMonth(thisMonth, -MONTHS_BACK)) setMonth(monthOf(last));
  };

  return (
    <div className="td-cal">
      {habits.length === 0 ? (
        <p className="td-note">Отмечайте, что делали: велосипед, баня, стрижка… Потом видно, когда было в последний раз. Алиса в Telegram тоже отмечает — «сегодня катался на велике».</p>
      ) : (
        <span className="td-eyebrow">Сегодня</span>
      )}
      <div className="td-hchips">
        {habits.map(h => {
          const on = !!todaySet?.has(h.id);
          return (
            <button key={h.id} type="button" className={'td-hchip' + (on ? ' is-on' : '')} aria-pressed={on}
              style={on ? { background: tint(h.color), borderColor: habitColor(h.color) } : undefined}
              onClick={() => toggle(h.id, today, !on)}>
              <i style={{ background: habitColor(h.color) }} />{h.name}
            </button>
          );
        })}
        <button type="button" className="td-hchip is-add" onClick={() => setHabitDlg('new')}>
          <Plus size={14} /> {habits.length ? 'Новое' : 'Что сделали сегодня?'}
        </button>
      </div>

      <div className="td-month">
        <button type="button" className="td-iconbtn" disabled={!canPrev} onClick={() => setMonth(m => shiftMonth(m, -1))} aria-label="Предыдущий месяц"><ChevronLeft size={18} /></button>
        <h5>{MONTHS[monthIdx(month)]} {month.slice(0, 4)}</h5>
        <button type="button" className="td-iconbtn" disabled={!canNext} onClick={() => setMonth(m => shiftMonth(m, 1))} aria-label="Следующий месяц"><ChevronRight size={18} /></button>
      </div>
      <div className="td-grid" role="grid">
        {WD_SHORT.map(w => <span key={w} className="td-wd">{w}</span>)}
        {cells.map((day, k) => {
          if (!day) return <span key={'x' + k} className="td-day is-out" />;
          const ids = [...(byDay.get(day) ?? [])].filter(id => habitById.has(id));
          const hit = focus ? ids.includes(focus) : false;
          const shown = focus ? [] : ids;
          const fh = focus ? habitById.get(focus) : undefined;
          return (
            <button key={day} type="button" className={'td-day' + (day === today ? ' is-today' : '') + (hit ? ' is-hit' : '')}
              disabled={day > today} onClick={() => setDayDlg(day)}
              style={hit && fh ? { background: tint(fh.color), color: habitColor(fh.color) } : undefined}
              aria-label={`${dayTitle(day, today)}${ids.length ? ': ' + ids.map(id => habitById.get(id)!.name).join(', ') : ''}`}>
              <b>{Number(day.slice(8))}</b>
              <span className="td-dots">
                {shown.slice(0, 3).map(id => <i key={id} style={{ background: habitColor(habitById.get(id)!.color) }} />)}
                {shown.length > 3 && <em>+{shown.length - 3}</em>}
              </span>
            </button>
          );
        })}
      </div>

      {byLast.length > 0 && (
        <>
          <span className="td-eyebrow">Последний раз</span>
          <ul className="td-last">
            {byLast.map(h => {
              const last = lastOf(h);
              const n = inMonth(h.id);
              return (
                <li key={h.id} className={focus === h.id ? 'is-focus' : undefined}>
                  <button type="button" className="td-lastbtn" onClick={() => pickFocus(h)} aria-pressed={focus === h.id}>
                    <i style={{ background: habitColor(h.color) }} />
                    <span className="td-lastname">
                      <b>{h.name}</b>
                      <small>в {MONTHS_IN[monthIdx(month)]} {n} · всего {h.total}</small>
                    </span>
                    <span className="td-lastwhen">
                      {last ? <>{relDay(last, today)}<small>{shortDate(last, today)}</small></> : <small>ещё не было</small>}
                    </span>
                  </button>
                  {focus === h.id && (
                    <button type="button" className="td-iconbtn" onClick={() => setHabitDlg(h)} aria-label={`«${h.name}»: переименовать или удалить`}>
                      <MoreHorizontal size={17} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}

      {dayDlg && (
        <DayDialog
          title={dayTitle(dayDlg, today)}
          habits={habits}
          on={byDay.get(dayDlg) ?? new Set()}
          onToggle={(id, v) => toggle(id, dayDlg, v)}
          onAdd={name => send({ op: 'mark.add', name, day: dayDlg })}
          onClose={() => setDayDlg(null)}
        />
      )}
      {habitDlg && (
        <HabitDialog
          habit={habitDlg === 'new' ? null : habitDlg}
          onClose={() => setHabitDlg(null)}
          onCreate={async name => { if (await send({ op: 'mark.add', name, day: today })) setHabitDlg(null); }}
          onRename={async name => {
            if (habitDlg === 'new') return;
            const id = habitDlg.id;
            if (await send({ op: 'habit.rename', id, name }, s => ({ ...s, habits: s.habits.map(h => (h.id === id ? { ...h, name } : h)) }))) setHabitDlg(null);
          }}
          onDelete={() => {
            if (habitDlg === 'new') return;
            const id = habitDlg.id;
            setHabitDlg(null);
            setFocus(null);
            void send({ op: 'habit.delete', id }, s => ({ ...s, habits: s.habits.filter(h => h.id !== id), marks: s.marks.filter(m => m.habitId !== id) }));
          }}
        />
      )}
    </div>
  );
}

function DayDialog({ title, habits, on, onToggle, onAdd, onClose }: {
  title: string;
  habits: TodoHabitDto[];
  on: Set<string>;
  onToggle: (habitId: string, on: boolean) => void;
  onAdd: (name: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const clean = name.replace(/\s+/g, ' ').trim();
  return (
    <TxDialog title={title} onClose={onClose}>
      <form className="planner-form" onSubmit={async e => {
        e.preventDefault();
        if (!clean) { onClose(); return; }
        if (await onAdd(clean)) setName('');
      }}>
        {habits.length > 0 && (
          <>
            <span className="field-label">Что делали</span>
            <div className="td-hchips">
              {habits.map(h => {
                const v = on.has(h.id);
                return (
                  <button key={h.id} type="button" className={'td-hchip' + (v ? ' is-on' : '')} aria-pressed={v}
                    style={v ? { background: tint(h.color), borderColor: habitColor(h.color) } : undefined}
                    onClick={() => onToggle(h.id, !v)}>
                    <i style={{ background: habitColor(h.color) }} />{h.name}
                  </button>
                );
              })}
            </div>
          </>
        )}
        <label>{habits.length ? 'Другое' : 'Что делали'}
          <input type="text" maxLength={40} enterKeyHint="done" placeholder="Например, Баня" value={name} onChange={e => setName(e.target.value)} />
        </label>
        <button type="submit" className="primary">{clean ? `Отметить «${clean}»` : 'Готово'}</button>
      </form>
    </TxDialog>
  );
}

function HabitDialog({ habit, onClose, onCreate, onRename, onDelete }: {
  habit: TodoHabitDto | null;
  onClose: () => void;
  onCreate: (name: string) => void;
  onRename: (name: string) => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState(habit?.name ?? '');
  const [confirm, setConfirm] = useState(false);
  const clean = name.replace(/\s+/g, ' ').trim();
  return (
    <TxDialog title={habit ? 'Занятие' : 'Что сделали сегодня?'} onClose={onClose}>
      <form className="planner-form" onSubmit={e => {
        e.preventDefault();
        if (!clean) return;
        if (habit) { if (clean === habit.name) onClose(); else onRename(clean); } else onCreate(clean);
      }}>
        <label>Название
          <input type="text" maxLength={40} autoFocus={!habit} placeholder="Например, Велосипед" value={name} onChange={e => setName(e.target.value)} />
        </label>
        {confirm && habit && (
          <p className="td-warn">
            {habit.total > 0
              ? `Удалится вместе с ${habit.total} ${plural(habit.total, 'отметкой', 'отметками', 'отметками')}. Нажмите корзину ещё раз.`
              : 'Нажмите корзину ещё раз, чтобы удалить.'}
          </p>
        )}
        <div className="form-actions">
          {habit && (
            <button type="button" className="delete" aria-label="Удалить занятие" onClick={() => (confirm ? onDelete() : setConfirm(true))}>
              <Trash2 size={18} />
            </button>
          )}
          <button type="submit" className="primary" disabled={!clean}>{habit ? 'Сохранить' : 'Отметить сегодня'}</button>
        </div>
      </form>
    </TxDialog>
  );
}
